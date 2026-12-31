"""External manifest contract, dependency gates and every required contribution."""

import pytest
import yaml

from shiori_sdk import __version__
from shiori_sdk.kernel import PackageContractError
from agent.plugin_host.discovery import discover_plugins
from agent.plugin_host.package_contract import validate_package
from agent.plugin_host.versions import satisfies


def _change(package, **values):
    path = package / "manifest.yaml"
    raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    if "frontend" in values and isinstance(values["frontend"], dict):
        values["frontend"] = {**raw.get("frontend", {}), **values["frontend"]}
    raw.update(values)
    path.write_text(yaml.safe_dump(raw), encoding="utf-8")


def test_valid_package_reads_version_and_every_renderer_entry(contract_package):
    result = validate_package(contract_package)
    assert result.manifest.version == "1.2.3"
    assert result.frontend is not None
    assert result.frontend.exports == ("ui", "background", "surface")


def test_missing_named_frontend_export_refuses_the_whole_package(contract_package):
    entry = contract_package / "frontend.mjs"
    entry.write_text("export const ui = {};", encoding="utf-8")
    _change(
        contract_package,
        frontend={"entry": "frontend.mjs", "css": [], "exports": ["ui", "background"]},
    )
    with pytest.raises(PackageContractError) as caught:
        validate_package(contract_package)
    assert caught.value.diagnostic.field == "frontend.entry"
    assert caught.value.diagnostic.code == "unsupported_format"


@pytest.mark.parametrize("namespace", ["roles", "remote", "notifications"])
def test_package_cannot_claim_a_host_rpc_namespace(contract_package, namespace):
    _change(contract_package, id=namespace)
    with pytest.raises(PackageContractError) as rejected:
        validate_package(contract_package)
    assert rejected.value.diagnostic.code == "invalid_manifest"


@pytest.mark.parametrize("distribution", ["builtin", "external"])
def test_package_accepts_host_supported_display_and_distribution_metadata(
    contract_package, distribution
):
    _change(
        contract_package,
        distribution=distribution,
        display_name="External Demo",
        category="system",
        default_enabled=False,
    )
    manifest = validate_package(contract_package).manifest
    assert manifest.distribution == distribution
    assert manifest.display_name == "External Demo"
    assert manifest.category == "system"
    assert manifest.default_enabled is False


@pytest.mark.parametrize(
    "values, code, field",
    [
        ({"runtime_api": ">=3.1.1 <4.0.0"}, "invalid_manifest", "manifest"),
        ({"version": "1.2"}, "invalid_version", "version"),
        ({"renderer": {}}, "invalid_manifest", "manifest"),
        ({"peer_dependencies": {}}, "invalid_manifest", "manifest"),
        ({"frontend": {"peers": {}}}, "missing_dependency", "frontend.peers"),
        ({"assets": ["../secret"]}, "invalid_path", "assets[0]"),
        ({"entry": "backend/missing.py"}, "missing_file", "entry"),
        (
            {
                "frontend": {
                    "peers": {
                        "react": "20.0.0",
                        "react-dom": "19.2.0",
                        "@yinfengwindy/shiori-sdk": ">=4.0.0 <4.3.0",
                    }
                }
            },
            "incompatible_runtime",
            "frontend.peers.react",
        ),
        (
            {
                "frontend": {
                    "peers": {
                        "react": "19.2.0",
                        "react-dom": "19.2.0",
                        "@yinfengwindy/shiori-sdk": ">=99.0.0",
                    }
                }
            },
            "incompatible_runtime",
            "frontend.peers.@yinfengwindy/shiori-sdk",
        ),
        ({"unknown": True}, "invalid_manifest", "manifest"),
        ({"distribution": "unknown"}, "invalid_manifest", "manifest"),
        ({"category": "unknown"}, "invalid_manifest", "manifest"),
        ({"default_enabled": "false"}, "invalid_manifest", "manifest"),
    ],
)
def test_rejects_manifest_with_structured_diagnostics(
    contract_package, values, code, field
):
    _change(contract_package, **values)
    with pytest.raises(PackageContractError) as caught:
        validate_package(contract_package)
    diagnostic = caught.value.diagnostic.to_dict()
    assert diagnostic["code"] == code
    assert diagnostic["field"] == field
    assert diagnostic["stage"] == "validation"
    assert diagnostic["state"] == "BLOCKED"
    assert diagnostic["reason"]


def test_declared_frontend_artifact_is_required(contract_package):
    (contract_package / "renderer/frontend.mjs").unlink()
    with pytest.raises(PackageContractError):
        validate_package(contract_package)


def test_css_is_required(contract_package):
    (contract_package / "renderer/style.css").unlink()
    with pytest.raises(PackageContractError) as caught:
        validate_package(contract_package)
    assert caught.value.diagnostic.field == "frontend.css[0]"


_NO_API = object()


@pytest.mark.parametrize("api", [2, "4", 4.0, 5, _NO_API])
def test_install_and_discovery_reject_every_api_but_integer_4(contract_package, api):
    """Install refuses before the trust prompt; an installed copy is BLOCKED.

    Both report ``unsupported_api``, and the installed copy keeps its name.
    """
    path = contract_package / "manifest.yaml"
    raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    raw.update(api=api, runtime_api=">=3.1.1 <4.0.0", package_contract=1)
    if api is _NO_API:
        del raw["api"]
    path.write_text(yaml.safe_dump(raw), encoding="utf-8")
    with pytest.raises(PackageContractError) as caught:
        validate_package(contract_package)
    assert (caught.value.diagnostic.code, caught.value.diagnostic.field) == (
        "unsupported_api",
        "api",
    )
    # The directory name differs from the id, so the row must read the manifest.
    installed = contract_package.rename(contract_package.parent / "installed_copy")
    [record] = discover_plugins(
        [installed.parent],
        external_roots=[installed.parent],
        namespace="t",
        strict=True,
    )
    assert (record.manifest.id, record.manifest.version) == ("external_demo", "1.2.3")
    assert record.admission is not None
    assert record.admission.to_dict() == caught.value.diagnostic.to_dict() | {
        "path": str(installed / "manifest.yaml")
    }


def test_external_schema_rejects_a_device_id(contract_package):
    _change(contract_package, id="con")
    with pytest.raises(PackageContractError) as caught:
        validate_package(contract_package)
    assert caught.value.diagnostic.field == "id"


def test_external_package_may_declare_channels(contract_package):
    _change(
        contract_package,
        inject=["channels"],
        contributes={
            "channels": [
                {
                    "name": "demo_chat",
                    "label": "Demo",
                    "chat_types": [
                        {"type": "private", "label": "私聊", "chat_id_label": "用户 ID"}
                    ],
                }
            ]
        },
    )
    result = validate_package(contract_package)
    assert [item.name for item in result.manifest.channels] == ["demo_chat"]


def test_external_channel_declaration_errors_block_the_package(contract_package):
    _change(
        contract_package,
        inject=["channels"],
        contributes={"channels": [{"name": "desktop", "label": "Desktop"}]},
    )
    with pytest.raises(PackageContractError) as caught:
        validate_package(contract_package)
    assert caught.value.diagnostic.code == "invalid_manifest"
    assert "desktop" in caught.value.diagnostic.reason


def test_sdk_constraint_blocks_install_and_an_installed_copy(contract_package):
    """A manifest that does not admit this SDK is refused and stays BLOCKED."""
    _change(contract_package, sdk=">=99.0.0")
    with pytest.raises(PackageContractError) as caught:
        validate_package(contract_package)
    assert (caught.value.diagnostic.code, caught.value.diagnostic.field) == (
        "incompatible_sdk",
        "sdk",
    )
    [record] = discover_plugins(
        [contract_package.parent],
        external_roots=[contract_package.parent],
        namespace="t",
        strict=True,
    )
    assert record.admission is not None
    assert record.admission.code == "incompatible_sdk"


def test_explicit_compatibility_line_admits_patch_and_rejects_next_line(
    contract_package, monkeypatch
):
    """Both actual package gates honor explicit bounds without narrowing old ranges."""
    from agent.plugin_host import manifest as manifest_module, frontend_contract

    raw = yaml.safe_load(
        (contract_package / "manifest.yaml").read_text(encoding="utf-8")
    )
    peers = {**raw["frontend"]["peers"], "@yinfengwindy/shiori-sdk": ">=4.1.0 <4.2.0"}
    _change(contract_package, sdk=">=4.1.0 <4.2.0", frontend={"peers": peers})
    for version in ("4.1.0", "4.1.9"):
        monkeypatch.setattr(manifest_module, "__version__", version)
        monkeypatch.setattr(frontend_contract, "__version__", version)
        assert validate_package(contract_package).manifest.id == "external_demo"
    monkeypatch.setattr(manifest_module, "__version__", "4.2.0")
    monkeypatch.setattr(frontend_contract, "__version__", "4.2.0")
    with pytest.raises(PackageContractError) as caught:
        validate_package(contract_package)
    assert (caught.value.diagnostic.code, caught.value.diagnostic.field) == (
        "incompatible_sdk",
        "sdk",
    )
    # Intentional legacy wide ranges retain their original meaning. Opening the
    # Python gate still leaves the frontend's independent bound in force.
    _change(contract_package, sdk=">=4.0.0")
    with pytest.raises(PackageContractError) as caught:
        validate_package(contract_package)
    assert (caught.value.diagnostic.code, caught.value.diagnostic.field) == (
        "incompatible_runtime",
        "frontend.peers.@yinfengwindy/shiori-sdk",
    )
    peers["@yinfengwindy/shiori-sdk"] = ">=4.0.0"
    _change(contract_package, frontend={"peers": peers})
    assert validate_package(contract_package).manifest.id == "external_demo"


def test_missing_sdk_constraint_is_an_invalid_manifest(contract_package):
    path = contract_package / "manifest.yaml"
    raw = yaml.safe_load(path.read_text(encoding="utf-8"))
    del raw["sdk"]
    path.write_text(yaml.safe_dump(raw), encoding="utf-8")
    with pytest.raises(PackageContractError) as caught:
        validate_package(contract_package)
    assert caught.value.diagnostic.code == "invalid_manifest"


def test_repository_plugin_declarations_admit_the_installed_sdk_and_siblings():
    import json
    import tomllib
    from packaging.requirements import Requirement
    from packaging.utils import canonicalize_name
    from bootstrap.paths import plugin_roots
    from agent.plugin_host.manifest import load_manifest

    runtime = __version__
    generation, line, _patch = map(int, runtime.split("."))
    compatible_patch = f"{generation}.{line}.999"
    next_line = f"{generation}.{line + 1}.0"

    def bounded(expression):
        return (
            satisfies(runtime, expression)
            and satisfies(compatible_patch, expression)
            and not satisfies(next_line, expression)
        )

    projects: dict[str, str] = {}
    dependencies: dict[str, list[Requirement]] = {}
    for root in plugin_roots():
        for directory in root.iterdir():
            if not (directory / "manifest.yaml").is_file():
                continue
            manifest = load_manifest(directory)
            assert manifest is not None
            assert bounded(manifest.sdk), (directory.name, manifest.sdk)
            frontend = manifest.metadata.get("frontend", {})
            peer_sets = (
                [frontend.get("peers", {})] if isinstance(frontend, dict) else []
            )
            npm = directory / "package.json"
            if npm.is_file():
                peer_sets.append(
                    json.loads(npm.read_text(encoding="utf-8")).get(
                        "peerDependencies", {}
                    )
                )
            for peers in peer_sets:
                if "@yinfengwindy/shiori-sdk" in peers:
                    assert bounded(peers["@yinfengwindy/shiori-sdk"]), (
                        directory.name,
                        peers,
                    )
            project = tomllib.loads(
                (directory / "pyproject.toml").read_text(encoding="utf-8")
            )["project"]
            assert manifest.version == project["version"], directory.name
            name = canonicalize_name(project["name"])
            projects[name] = project["version"]
            requirements = [
                *project["dependencies"],
                *project.get("optional-dependencies", {}).get("test", []),
            ]
            sdk = [
                Requirement(value)
                for value in requirements
                if value.startswith("shiori-sdk")
            ]
            assert sdk and all(
                runtime in requirement.specifier
                and compatible_patch in requirement.specifier
                and next_line not in requirement.specifier
                for requirement in sdk
            ), directory.name
            dependencies[name] = [Requirement(value) for value in requirements]

    # Real package pins must resolve to the sibling wheels built for this release.
    for name, requirements in dependencies.items():
        for requirement in requirements:
            sibling = canonicalize_name(requirement.name)
            if sibling.startswith("shiori-plugin-"):
                assert sibling in projects, (name, requirement)
                assert projects[sibling] in requirement.specifier, (name, requirement)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "relation, after",
    [
        ("replaces", {"first": "BLOCKED", "external_demo": "ACTIVE"}),
        ("conflicts", {"first": "BLOCKED", "external_demo": "BLOCKED"}),
    ],
)
async def test_trusted_package_relations_take_effect_only_after_approval(
    contract_package, tmp_path, relation, after
):
    from functools import partial
    from desktop_bridge.runtime.plugin_trust_store import PluginTrustStore
    from agent.plugin_host.package_fingerprint import inspect_package_content
    from agent.plugin_host.settings import PluginGenerationSettings
    from tests.support.plugin_kernel import host_kernel, set_plugin_enabled

    _change(contract_package, **{relation: ["first"]})
    import json
    from jsonschema import Draft202012Validator
    from tests.support.plugin_kernel import REPOSITORY_ROOT

    schema = json.loads(
        (REPOSITORY_ROOT / "packages/sdk/manifest.schema.json").read_text(
            encoding="utf-8"
        )
    )
    Draft202012Validator(schema).validate(
        yaml.safe_load((contract_package / "manifest.yaml").read_text(encoding="utf-8"))
    )
    validated = validate_package(contract_package)
    assert getattr(validated.manifest, relation) == ("first",)
    first = tmp_path / "builtins" / "first"
    (first / "backend").mkdir(parents=True)
    (first / "manifest.yaml").write_text(
        "api: 4\nsdk: '>=4.0.0 <4.3.0'\nid: first\n", encoding="utf-8"
    )
    (first / "backend/plugin.py").write_text(
        "async def setup(ctx): ctx.expose('first')\n", encoding="utf-8"
    )
    trust = PluginTrustStore(tmp_path)
    kernel = host_kernel(
        [first.parent, tmp_path],
        external_plugin_dirs=[tmp_path],
        settings=PluginGenerationSettings(
            workspace=tmp_path, is_trusted=partial(trust.is_trusted, activation=True)
        ),
    )
    await kernel.load_all()
    try:
        assert kernel.view("first").state == "ACTIVE"
        assert kernel.view("external_demo").state == "UNTRUSTED"
        content = inspect_package_content(contract_package)
        trust.approve(contract_package, content.fingerprint, approved_session="")
        candidate = next(
            record
            for record in kernel.inspect_candidates()
            if record.manifest.id == "external_demo"
        )
        await kernel.admit_trusted_candidate(candidate)
        await set_plugin_enabled(kernel, "external_demo", True)
        assert {view.plugin_id: view.state for view in kernel.views()} == after
    finally:
        await kernel.terminate_all(force=True)


@pytest.mark.parametrize("relation", ["replaces", "conflicts"])
@pytest.mark.parametrize("targets", ["first", ["../first"], ["external_demo"]])
def test_package_relations_reject_malformed_or_self_targets_before_trust(
    contract_package, relation, targets
):
    _change(contract_package, **{relation: targets})
    with pytest.raises(PackageContractError) as rejected:
        validate_package(contract_package)
    assert rejected.value.diagnostic.code == "invalid_manifest"
