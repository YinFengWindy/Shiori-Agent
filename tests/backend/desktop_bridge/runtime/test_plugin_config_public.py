"""Real plugin schemas, committed TOML and shared transactions guard public edits."""

import asyncio
import json
import tomllib

import pytest

from desktop_bridge.operation_context import PROCESS_EPOCH
from shiori_host_testing.bridge import plugin_bridge_request


@pytest.fixture
async def config_runtime(plugin_runtime, tmp_path, monkeypatch):
    package = tmp_path / "source" / "configuration_probe"
    (package / "backend").mkdir(parents=True)
    (package / "manifest.yaml").write_text(
        "api: 4\nsdk: '>=4.0.0 <4.2.0'\nid: configuration_probe\n"
        "inject: [config]\nconfig_model: Config\n",
        encoding="utf-8",
    )
    (package / "backend/plugin.py").write_text(
        """from pydantic import BaseModel, Field, field_validator
class Credential(BaseModel):
    timeout_seconds: int = 10
class Auth(BaseModel):
    credential: Credential = Field(default_factory=Credential)
class Endpoint(BaseModel):
    auth: Auth = Field(default_factory=Auth)
class Entry(BaseModel):
    name: str
    token: str = ''
class Config(BaseModel):
    label: str = 'initial'
    count: int = 0
    endpoint: Endpoint = Field(default_factory=Endpoint)
    token: str = Field(default='SYNTHETIC_DEFAULT_SECRET', examples=['SYNTHETIC_EXAMPLE_SECRET'])
    rows: list[Entry] = Field(default_factory=list)
    large: list[int] = Field(default_factory=list)
    blob: str = ''
    groups: dict[str, dict[str, str]] = Field(default_factory=dict)
    @field_validator('count')
    @classmethod
    def count_value(cls, value):
        if value == 13:
            raise ValueError('SYNTHETIC_VALIDATOR_SECRET')
        return value
async def setup(ctx):
    pass
""",
        encoding="utf-8",
    )
    monkeypatch.setattr(
        "shiori_host_testing.pytest_plugin.plugin_directory", lambda _: package
    )
    monkeypatch.setenv("SYNTHETIC_CONFIG_REFERENCE", "SYNTHETIC_RESOLVED_SECRET")
    config = (
        '[plugins.configuration_probe]\nlabel="initial"\ncount=0\n'
        'token="${SYNTHETIC_CONFIG_REFERENCE}"\n'
        'rows=[{name="first",token="SYNTHETIC_FIRST_SECRET"},'
        '{name="second",token="SYNTHETIC_SECOND_SECRET"}]\n'
        f"large={json.dumps(list(range(4100)))}\n"
        f'blob="{"x" * (270 * 1024)}"\n'
    )
    async with plugin_runtime(("configuration_probe",), config) as (bridge, path):
        row = next(
            item
            for item in bridge.plugin_management.list({})["plugins"]
            if item["id"] == "configuration_probe"
        )
        yield bridge, path, row["candidate_ref"]


async def read(bridge, candidate):
    result = await plugin_bridge_request(
        bridge, "plugin.config.read", {"candidate_ref": candidate}
    )
    assert result.error is None
    return result.payload


async def patch(bridge, snapshot, operation, changes):
    return await plugin_bridge_request(
        bridge,
        "plugin.config.patch",
        {
            "operation_id": operation,
            "expected_epoch": PROCESS_EPOCH,
            "candidate_ref": snapshot["candidate_ref"],
            "schema_revision": snapshot["schema_revision"],
            "base_config_revision": snapshot["config_revision"],
            "changes": changes,
        },
    )


def table(path):
    return tomllib.loads(path.read_text(encoding="utf-8"))["plugins"][
        "configuration_probe"
    ]


async def test_public_edit_preserves_raw_reference_large_siblings_and_scrubs_validator(
    config_runtime,
):
    bridge, path, candidate = config_runtime
    snapshot = await read(bridge, candidate)
    assert snapshot["status"] == "editable"
    public = json.dumps(snapshot)
    assert "SYNTHETIC" not in public and "${" not in public
    assert any(
        field["path"] == ["large"] and field["available"] is None
        for field in snapshot["protected_fields"]
    )
    before = table(path)
    saved = await patch(
        bridge,
        snapshot,
        "nested-timeout",
        [
            {
                "kind": "set",
                "path": ["endpoint", "auth", "credential", "timeout_seconds"],
                "value": 25,
            }
        ],
    )
    assert saved.error is None
    persisted = table(path)
    assert persisted["endpoint"]["auth"]["credential"]["timeout_seconds"] == 25
    assert persisted["token"] == before["token"] == "${SYNTHETIC_CONFIG_REFERENCE}"
    assert persisted["large"] == before["large"] and persisted["blob"] == before["blob"]
    rejected = await patch(
        bridge,
        snapshot,
        "invalid-value",
        [{"kind": "set", "path": ["count"], "value": 13}],
    )
    assert rejected.error is not None
    assert "SYNTHETIC" not in json.dumps(rejected.to_dict())
    assert table(path)["count"] == 0
    bridge.app.core.plugin_manager.config_schemas.unregister("configuration_probe")
    replay = await patch(
        bridge,
        snapshot,
        "nested-timeout",
        [
            {
                "kind": "set",
                "path": ["endpoint", "auth", "credential", "timeout_seconds"],
                "value": 25,
            }
        ],
    )
    assert replay.error is None and replay.payload == saved.payload


async def test_sdk_concurrent_patches_merge_and_original_full_memo_survives_schema_removal(
    config_runtime,
):
    bridge, path, _candidate = config_runtime
    first_payload = {
        "plugin_id": "configuration_probe",
        "patch": {"label": "first"},
        "operation_id": "sdk-first",
    }
    first, second = await asyncio.gather(
        plugin_bridge_request(bridge, "plugin.config.patchLocal", first_payload),
        plugin_bridge_request(
            bridge,
            "plugin.config.patchLocal",
            {
                "plugin_id": "configuration_probe",
                "patch": {"count": 2},
                "operation_id": "sdk-second",
            },
        ),
    )
    assert first.error is second.error is None
    assert table(path)["label"] == "first" and table(path)["count"] == 2
    original = json.loads(json.dumps(first.payload))
    await plugin_bridge_request(
        bridge,
        "plugin.config.patchLocal",
        {
            "plugin_id": "configuration_probe",
            "patch": {"label": "later"},
            "operation_id": "sdk-later",
        },
    )
    bridge.app.core.plugin_manager.config_schemas.unregister("configuration_probe")
    recovered = await plugin_bridge_request(
        bridge, "plugin.config.patchLocal", first_payload
    )
    assert recovered.error is None and recovered.payload == original
    assert table(path)["label"] == "later"


async def test_protected_array_reorder_requires_new_values_and_exact_revision(
    config_runtime,
):
    bridge, path, candidate = config_runtime
    snapshot = await read(bridge, candidate)
    revision = next(
        item["field_revision"]
        for item in snapshot["atomic_fields"]
        if item["path"] == ["rows"]
    )
    change = {
        "kind": "set",
        "path": ["rows"],
        "expected_field_revision": revision,
        "value": [{"name": "second"}, {"name": "first"}],
        "protected_decisions": [
            {"relative_path": [index, "token"], "edit": {"action": "keep"}}
            for index in range(2)
        ],
    }
    before = table(path)["rows"]
    rejected = await patch(bridge, snapshot, "ambiguous-reorder", [change])
    assert rejected.error is not None and table(path)["rows"] == before
    change["protected_decisions"] = [
        {
            "relative_path": [0, "token"],
            "edit": {"action": "replace", "value": "SYNTHETIC_NEW_SECRET"},
        },
        {"relative_path": [1, "token"], "edit": {"action": "clear"}},
    ]
    saved = await patch(bridge, snapshot, "explicit-reorder", [change])
    assert saved.error is None
    assert table(path)["rows"] == [
        {"name": "second", "token": "SYNTHETIC_NEW_SECRET"},
        {"name": "first", "token": ""},
    ]
    stale = await patch(bridge, snapshot, "stale-reorder", [change])
    assert (
        stale.error is not None and stale.error.code == "plugin_config_field_conflict"
    )


async def test_opaque_array_keep_needs_no_cas_but_clear_does(config_runtime):
    bridge, path, candidate = config_runtime
    snapshot = await read(bridge, candidate)
    revision = next(
        item["field_revision"]
        for item in snapshot["atomic_fields"]
        if item["path"] == ["large"]
    )
    keep = {
        "kind": "protected",
        "path": ["large"],
        "edit": {"action": "keep"},
        "expected_field_revision": "stale",
    }
    saved = await patch(
        bridge,
        snapshot,
        "keep-large",
        [keep, {"kind": "set", "path": ["count"], "value": 4}],
    )
    assert saved.error is None and len(table(path)["large"]) == 4100
    clear = {**keep, "edit": {"action": "clear"}}
    stale = await patch(bridge, snapshot, "stale-clear", [clear])
    assert stale.error is not None and table(path)["large"]
    clear["expected_field_revision"] = revision
    cleared = await patch(bridge, snapshot, "clear-large", [clear])
    assert cleared.error is None and table(path)["large"] == []


async def test_empty_object_creation_rechecks_current_effective_value_under_the_lock(
    config_runtime,
):
    bridge, path, candidate = config_runtime
    snapshot = await read(bridge, candidate)
    # The default endpoint exists even though no raw table has been written.
    default_rejected = await patch(
        bridge,
        snapshot,
        "empty-default",
        [{"kind": "set", "path": ["endpoint"], "value": {}}],
    )
    assert default_rejected.error is not None
    created = await patch(
        bridge,
        snapshot,
        "create-empty",
        [{"kind": "set", "path": ["groups", "new"], "value": {}}],
    )
    assert created.error is None and table(path)["groups"]["new"] == {}
    concurrent = await plugin_bridge_request(
        bridge,
        "plugin.config.patchLocal",
        {
            "plugin_id": "configuration_probe",
            "operation_id": "other-object-write",
            "patch": {"groups": {"new": {"keep": "other writer"}}},
        },
    )
    assert concurrent.error is None
    stale = await patch(
        bridge,
        snapshot,
        "stale-empty",
        [{"kind": "set", "path": ["groups", "new"], "value": {}}],
    )
    assert (
        stale.error is not None
        and table(path)["groups"]["new"]["keep"] == "other writer"
    )
