"""Immutable reports, scoped receipts and actual source pins survive copy lifetimes."""

import json
import time
from uuid import uuid4

import pytest
import httpx

from client_api.caller import ClientCaller
from client_api.contracts.diagnostics import DiagnosticRow
from client_api.diagnostic_projection import safe_native_rows
from client_api.diagnostics import ClientDiagnostics
from desktop_bridge.operation_context import PROCESS_EPOCH
from tests.backend.client_api.test_native_host import registered_parent
from tests.backend.client_api.test_access_management import managed
from tests.backend.client_api.test_access import HEADERS, COOKIE_NAME


async def request(bridge, method, payload, caller=None):
    return await bridge.invoke(
        {"id": method, "method": method, "payload": payload},
        caller=caller or ClientCaller.local_owner(),
    )


async def collect(bridge, operation="collect", caller=None):
    response = await request(
        bridge,
        "diagnostics.export",
        {
            "operation_id": operation,
            "expected_epoch": PROCESS_EPOCH,
            "include_host": False,
        },
        caller,
    )
    assert response.error is None
    return response.payload


async def test_report_receipt_is_scope_owned_and_contains_only_fixed_collector_data(
    local_bridge,
):
    marker = "SYNTHETIC_PRIVATE_DIAGNOSTIC_SECRET"
    (local_bridge.files.workspace / "private-log.txt").write_text(
        marker, encoding="utf-8"
    )
    phone = ClientCaller.paired_owner("phone", lambda: None)
    report = await collect(local_bridge, caller=phone)
    ref = report["resource"]["id"]
    assert report["resource"]["kind"] == "file"
    path, _name = local_bridge.files.resources.source(ref, "device:phone")
    data = path.read_text(encoding="utf-8")
    assert marker not in data and str(local_bridge.files.workspace) not in data
    assert json.loads(data)["format"] == "shiori-diagnostics-v1"
    old_epoch = "0" * 32 if PROCESS_EPOCH != "0" * 32 else "1" * 32
    orphan = local_bridge.diagnostics.base / old_epoch / ("f" * 32 + ".json")
    orphan.parent.mkdir()
    orphan.write_bytes(b"old synthetic report")
    unrelated = orphan.parent / "keep-note.json"
    unrelated.write_bytes(b"unrelated")
    sibling = ClientDiagnostics(local_bridge)
    assert not orphan.exists() and unrelated.exists() and path.exists()
    await sibling.aclose()
    original = await request(
        local_bridge,
        "diagnostics.operation",
        {
            "operation_id": "collect",
            "expected_epoch": PROCESS_EPOCH,
        },
        phone,
    )
    assert original.payload["found"] and original.payload["result"] == report
    # Other applicants cannot evict a report's recovery identity while its
    # immutable bytes are still owned. Terminal receipts remain bounded.
    for index in range(66):
        transient = await collect(local_bridge, operation=f"transient-{index}")
        released = await request(
            local_bridge,
            "diagnostics.release",
            {"expected_epoch": PROCESS_EPOCH, "export_id": transient["export_id"]},
        )
        assert released.error is None
    retained = await request(
        local_bridge,
        "diagnostics.operation",
        {"operation_id": "collect", "expected_epoch": PROCESS_EPOCH},
        phone,
    )
    assert retained.payload["found"] and retained.payload["result"] == report
    assert len(local_bridge.diagnostics._operations) == 64
    foreign = await request(
        local_bridge,
        "diagnostics.operation",
        {
            "operation_id": "collect",
            "expected_epoch": PROCESS_EPOCH,
        },
    )
    assert not foreign.payload["found"]
    with pytest.raises(FileNotFoundError):
        local_bridge.files.resources.source(ref, "local")
    local_bridge.diagnostics.invalidate_scope("device:phone")
    absent = await request(
        local_bridge,
        "diagnostics.operation",
        {
            "operation_id": "collect",
            "expected_epoch": PROCESS_EPOCH,
        },
        phone,
    )
    assert not absent.payload["found"] and not path.exists()
    rows, dropped = safe_native_rows(
        [
            DiagnosticRow(component="host", code="platform", value="win32"),
            DiagnosticRow(component="updater", code="phase", value=marker),
            DiagnosticRow(component="host", code="private_log", value=marker),
        ]
    )
    assert dropped and [row.code for row in rows] == ["platform"]


async def test_report_expiry_prevents_new_reads_but_retains_actual_borrow_until_release(
    local_bridge,
):
    report = await collect(local_bridge)
    ref = report["resource"]["id"]
    lease = local_bridge.files.resources.borrow(ref, "local")
    path, _ = local_bridge.files.resources.source(ref, "local")
    record = local_bridge.diagnostics._reports[report["export_id"]]
    record.expires = time.monotonic() - 1
    local_bridge.diagnostics._expire()
    assert path.exists() and lease.validate() == lease.resource
    assert path.read_bytes()
    with pytest.raises(FileNotFoundError):
        local_bridge.files.resources.borrow(ref, "local")
    receipt = await request(
        local_bridge,
        "diagnostics.operation",
        {
            "operation_id": "collect",
            "expected_epoch": PROCESS_EPOCH,
        },
    )
    assert not receipt.payload["found"]
    await collect(local_bridge, operation="second")
    full = await request(
        local_bridge,
        "diagnostics.export",
        {
            "operation_id": "third",
            "expected_epoch": PROCESS_EPOCH,
            "include_host": False,
        },
    )
    assert full.error is not None and full.error.code == "diagnostic_busy"
    lease.release()
    lease.release()
    assert not path.exists()
    assert (await collect(local_bridge, operation="after-release"))["resource"][
        "availability"
    ] == "available"


async def test_diagnostic_http_download_uses_real_scoped_resource_lease(local_bridge):
    async with managed(local_bridge) as owner:
        invitation = owner.create_pairing()
        device, token = await owner.pair(
            invitation["pairing_url"].split("#")[1], "phone"
        )
        caller = ClientCaller.paired_owner(
            device["id"], lambda: owner.authenticate(token)
        )
        report = await collect(local_bridge, caller=caller)
        ref = report["resource"]["id"]
        path, _ = local_bridge.files.resources.source(ref, caller.receipt_scope)
        async with httpx.AsyncClient(
            base_url=owner.status()["local_url"],
            headers={
                **HEADERS,
                "Cookie": f"{COOKIE_NAME}={token}",
            },
            trust_env=False,
        ) as client:
            response = await client.get(f"/api/resources/{ref}")
        assert response.status_code == 200 and response.content == path.read_bytes()
        assert local_bridge.diagnostics._reports[report["export_id"]].borrowed == 0


async def test_main_copy_id_recovers_lost_ack_and_late_closed_acquire_cannot_reopen(
    local_bridge,
):
    async with registered_parent(local_bridge) as (target, _actions):
        connection = local_bridge.native_parent.require_target(
            target["host_ref"], target["expected_host_epoch"]
        )
        main = ClientCaller.local_owner(connection.identity.connection_id)
        report = await collect(local_bridge)
        ref = report["resource"]["id"]
        identity = f"1:{uuid4()}"
        payload = {"ref": ref, "lease_id": identity, "expected_epoch": PROCESS_EPOCH}
        first = await request(local_bridge, "resources.borrowLocal", payload, main)
        repeated = await request(local_bridge, "resources.borrowLocal", payload, main)
        assert (
            first.error is repeated.error is None and first.payload == repeated.payload
        )
        record = local_bridge.diagnostics._reports[report["export_id"]]
        assert record.borrowed == 1
        # Ordinary local authority is insufficient without registered parent attribution.
        ordinary = await request(
            local_bridge,
            "resources.borrowLocal",
            {**payload, "lease_id": f"2:{uuid4()}"},
        )
        assert ordinary.error is not None
        closed = f"2:{uuid4()}"
        released = await request(
            local_bridge,
            "resources.releaseLocal",
            {"lease_id": closed, "expected_epoch": PROCESS_EPOCH},
            main,
        )
        assert released.error is None
        late = await request(
            local_bridge, "resources.borrowLocal", {**payload, "lease_id": closed}, main
        )
        assert late.error is not None
        # Advancing the bounded recent window never evicts an active old copy.
        await request(
            local_bridge,
            "resources.releaseLocal",
            {"lease_id": f"70:{uuid4()}", "expected_epoch": PROCESS_EPOCH},
            main,
        )
        too_old = await request(
            local_bridge,
            "resources.borrowLocal",
            {**payload, "lease_id": f"3:{uuid4()}"},
            main,
        )
        assert too_old.error is not None and record.borrowed == 1
        path, _ = local_bridge.files.resources.source(ref, "local")
        await request(
            local_bridge,
            "diagnostics.release",
            {"export_id": report["export_id"], "expected_epoch": PROCESS_EPOCH},
        )
        assert path.exists()
        final = await request(
            local_bridge,
            "resources.releaseLocal",
            {"lease_id": identity, "expected_epoch": PROCESS_EPOCH},
            main,
        )
        assert final.error is None and not path.exists()
        duplicate_release = await request(
            local_bridge,
            "resources.releaseLocal",
            {"lease_id": identity, "expected_epoch": PROCESS_EPOCH},
            main,
        )
        assert duplicate_release.error is None
