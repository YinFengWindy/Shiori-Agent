"""Real plugin schemas, committed TOML and shared transactions guard public edits."""

import asyncio
import json
import tomllib

import pytest

from desktop_bridge.operation_context import PROCESS_EPOCH
from shiori_host_testing.bridge import plugin_bridge_request
from client_api.access import AccessDenied
from client_api.caller import ClientCaller
from desktop_bridge.server import DesktopBridgeServer
from desktop_bridge.runtime.apply import RuntimeApplyError, RuntimeApplyRejected
from desktop_bridge.runtime.plugin_config_public import safe_config_failure
from tests.backend.client_api.test_access_management import managed, local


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
    assert stale.error.details == {"request_outcome": "rejected"}
    assert table(path)["rows"] == [
        {"name": "second", "token": "SYNTHETIC_NEW_SECRET"},
        {"name": "first", "token": ""},
    ]
    assert not bridge.public_plugin_config.operation("stale-reorder", PROCESS_EPOCH)[
        "found"
    ]


async def test_removed_protected_array_item_requires_clear_and_preserves_remaining_secret(
    config_runtime,
):
    bridge, path, candidate = config_runtime
    snapshot = await read(bridge, candidate)
    revision = next(
        item["field_revision"]
        for item in snapshot["atomic_fields"]
        if item["path"] == ["rows"]
    )
    before = table(path)
    change = {
        "kind": "set",
        "path": ["rows"],
        "value": [{"name": "first"}],
        "expected_field_revision": revision,
        "protected_decisions": [
            {"relative_path": [0, "token"], "edit": {"action": "keep"}},
            {"relative_path": [1, "token"], "edit": {"action": "keep"}},
        ],
    }
    missing_keep = await patch(bridge, snapshot, "removed-secret-keep", [change])
    assert missing_keep.error is not None and table(path) == before
    change["protected_decisions"][1]["edit"] = {
        "action": "replace",
        "value": "SYNTHETIC_REMOVED_REPLACEMENT",
    }
    missing_replace = await patch(bridge, snapshot, "removed-secret-replace", [change])
    assert missing_replace.error is not None and table(path) == before
    change["protected_decisions"][1]["edit"] = {"action": "clear"}
    removed = await patch(bridge, snapshot, "removed-secret-clear", [change])
    assert removed.error is None
    expected = {**before, "rows": [before["rows"][0]]}
    assert table(path) == expected


async def test_public_patch_rechecks_revoked_grant_after_waiting_for_settings_lock(
    config_runtime,
):
    service, path, _candidate = config_runtime
    server = DesktopBridgeServer(service.app.core, app=service.app, config_path=path)
    try:
        async with managed(server) as access:
            invitation = access.create_pairing()
            device, token = await access.pair(
                invitation["pairing_url"].split("#")[1], "queued-config-phone"
            )
            caller = ClientCaller.paired_owner(
                device["id"], lambda: access.authenticate(token)
            )
            entry = server.service.plugin_management.public_catalog()["plugins"][0]
            snapshot = await read(server.service, entry["candidate_ref"])
            before = path.read_bytes()
            lock = server.service.settings._lock
            await lock.acquire()
            pending = asyncio.create_task(
                server.invoke(
                    {
                        "id": "queued-config",
                        "method": "plugin.config.patch",
                        "payload": {
                            "operation_id": "queued-before-revoke",
                            "expected_epoch": PROCESS_EPOCH,
                            "candidate_ref": snapshot["candidate_ref"],
                            "schema_revision": snapshot["schema_revision"],
                            "base_config_revision": snapshot["config_revision"],
                            "changes": [{"kind": "set", "path": ["count"], "value": 8}],
                        },
                    },
                    caller=caller,
                )
            )
            try:
                async with asyncio.timeout(5):
                    while not lock._waiters:
                        await asyncio.sleep(0)
                revoked = await local(
                    server,
                    "remote.devices.revoke",
                    {
                        "operation_id": "withdraw-before-commit",
                        "expected_epoch": PROCESS_EPOCH,
                        "device_id": device["id"],
                    },
                )
                assert revoked["applied"]
                with pytest.raises(AccessDenied):
                    caller.recheck()
            finally:
                lock.release()
            with pytest.raises(AccessDenied):
                await pending
            assert path.read_bytes() == before
            assert (
                server.service.app.config.plugins["configuration_probe"]["count"] == 0
            )
            assert (
                caller.receipt_scope,
                "queued-before-revoke",
            ) not in server.service.settings._results
    finally:
        await server.aclose()


def test_safe_config_rejection_survives_reprojection_without_trusting_exception_details():
    rejected = RuntimeApplyRejected(
        "plugin_config_invalid",
        "SYNTHETIC_PRIVATE_FAILURE",
        unsafe="SYNTHETIC_PRIVATE_DETAILS",
    )
    projected = safe_config_failure(safe_config_failure(rejected))
    assert isinstance(projected, RuntimeApplyRejected)
    assert projected.code == "plugin_config_invalid"
    assert projected.details == {"request_outcome": "rejected"}
    assert "SYNTHETIC" not in str(projected)
    uncertain = safe_config_failure(
        RuntimeApplyError(
            "plugin_reload_failed",
            "SYNTHETIC_RAW_PLUGIN_ERROR",
            request_outcome="rejected",
        )
    )
    assert not isinstance(uncertain, RuntimeApplyRejected)
    assert uncertain.details == {}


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
