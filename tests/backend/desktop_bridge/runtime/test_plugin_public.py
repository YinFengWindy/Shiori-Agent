"""Public callers observe real settings commits and durable partial trust outcomes."""

import json
import tomllib
from pathlib import Path

from desktop_bridge.operation_context import PROCESS_EPOCH, caller_scope
from client_api.contracts.plugins import ClientPluginOperation
from shiori_host_testing.bridge import plugin_bridge_request
from tests.backend.desktop_bridge.runtime.test_service import (
    first_trust_runtime as first_trust_runtime,
)


async def test_public_enable_recovers_original_commit_before_mutable_candidate_lookup(
    plugin_runtime, monkeypatch
):
    package = Path(__file__).resolve().parents[3] / "fixtures" / "plugins" / "hello"
    monkeypatch.setattr(
        "shiori_host_testing.pytest_plugin.plugin_directory", lambda _: package
    )
    async with plugin_runtime(("hello",)) as (bridge, path):
        row = (await plugin_bridge_request(bridge, "plugins.catalog")).payload[
            "plugins"
        ][0]
        payload = {
            "operation_id": "public-disable",
            "expected_epoch": PROCESS_EPOCH,
            "expected_generation": bridge.app.generation,
            "candidate_ref": row["candidate_ref"],
            "enabled": False,
        }
        saved = await plugin_bridge_request(bridge, "plugins.enable", payload)
        assert saved.error is None
        assert (
            tomllib.loads(path.read_text(encoding="utf-8"))["plugins"]["hello"][
                "enabled"
            ]
            is False
        )
        assert not bridge.app.core.plugin_manager.active_plugin_ids
        monkeypatch.setattr(
            bridge.plugin_management.catalog,
            "resolve",
            lambda *_: (_ for _ in ()).throw(ValueError("SYNTHETIC_MUTABLE_LOOKUP")),
        )
        replay = await plugin_bridge_request(bridge, "plugins.enable", payload)
        assert replay.error is None and replay.payload == saved.payload
        query = {
            "operation_id": payload["operation_id"],
            "expected_epoch": PROCESS_EPOCH,
        }
        receipt = await plugin_bridge_request(bridge, "plugins.operation", query)
        ClientPluginOperation.model_validate(receipt.payload)
        assert receipt.payload["result"] == saved.payload
        scope = caller_scope.set("device:foreign")
        try:
            foreign = await plugin_bridge_request(bridge, "plugins.operation", query)
            assert not foreign.payload["found"]
        finally:
            caller_scope.reset(scope)
        conflicting = await plugin_bridge_request(
            bridge, "plugins.enable", {**payload, "enabled": True}
        )
        assert conflicting.error.code == "runtime_operation_conflict"


async def test_public_trust_retains_partial_receipt_without_raw_activation_failure(
    first_trust_runtime, monkeypatch
):
    bridge, app, _private = first_trust_runtime
    row = next(
        row
        for row in bridge.plugin_management.public_catalog()["plugins"]
        if row["plugin_id"] == "first_trust"
    )

    def fail_service(_core):
        raise RuntimeError("SYNTHETIC_PRIVATE_PLUGIN_ERROR")

    monkeypatch.setattr(bridge, "_prepare", fail_service)
    payload = {
        "operation_id": "public-trust",
        "expected_epoch": PROCESS_EPOCH,
        "expected_generation": app.generation,
        "candidate_ref": row["candidate_ref"],
        "trust_ref": row["trust_ref"],
        "enable": True,
    }
    failed = await plugin_bridge_request(bridge, "plugins.trust.confirm", payload)
    assert failed.error is not None and failed.error.code == "plugin_operation_partial"
    assert "SYNTHETIC" not in str(failed.error)
    receipt = await plugin_bridge_request(
        bridge,
        "plugins.operation",
        {"operation_id": "public-trust", "expected_epoch": PROCESS_EPOCH},
    )
    ClientPluginOperation.model_validate(receipt.payload)
    assert receipt.payload["result"]["trusted"] is True
    assert receipt.payload["result"]["activation"] == "failed"
    assert "SYNTHETIC" not in json.dumps(receipt.payload)
    actual = next(
        row
        for row in bridge.plugin_management.list({})["plugins"]
        if row["id"] == "first_trust"
    )
    assert actual["trusted"] and actual["state"] == "FAILED"
    replay = await plugin_bridge_request(bridge, "plugins.trust.confirm", payload)
    assert replay.error.code == "plugin_operation_partial"
