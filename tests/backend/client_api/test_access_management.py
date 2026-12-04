"""Public owner actions preserve actual access authorization and listener lifetimes."""

import asyncio
import json
from contextlib import asynccontextmanager

import pytest
from websockets.exceptions import ConnectionClosed

from client_api.access import AccessDenied, RemoteAccessController
from client_api.caller import ClientCaller
from desktop_bridge.operation_context import PROCESS_EPOCH
from tests.backend.client_api.test_access import ORIGIN, remote_socket, unused_port


@asynccontextmanager
async def managed(bridge):
    controller = RemoteAccessController(bridge, bridge.role_store.workspace)
    bridge.set_remote_access(controller)
    await controller.handle(
        "remote.configure",
        {
            "enabled": True,
            "public_origin": ORIGIN,
            "port": unused_port(),
        },
    )
    try:
        yield controller
    finally:
        await controller.aclose()


async def local(bridge, method, payload=None):
    response = await bridge.invoke(
        {"id": "control", "method": method, "payload": payload or {}},
        caller=ClientCaller.local_owner(),
    )
    assert response.error is None
    return response.payload


async def test_phone_self_disable_settles_listener_without_waiting_for_its_own_request(
    local_bridge,
):
    async with managed(local_bridge) as owner:
        invitation = owner.create_pairing()
        device, token = await owner.pair(
            invitation["pairing_url"].split("#")[1], "phone"
        )
        current = await local(local_bridge, "remote.status")
        async with remote_socket(owner, token) as socket:
            await socket.send(
                json.dumps(
                    {
                        "id": "disable",
                        "method": "remote.configure",
                        "payload": {
                            "operation_id": "self-disable",
                            "expected_epoch": PROCESS_EPOCH,
                            "expected_revision": current["revision"],
                            "patch": {"enabled": False},
                        },
                    }
                )
            )
            async with asyncio.timeout(3):
                with pytest.raises(ConnectionClosed):
                    while True:
                        await socket.recv()
            await asyncio.wait_for(asyncio.shield(owner._reconcile_task), 2)
        assert not owner.status()["enabled"] and owner._listener is None
        with pytest.raises(AccessDenied):
            owner.authenticate(token)
        receipt = owner.management._results[(f"device:{device['id']}", "self-disable")][
            2
        ]
        assert receipt["applied"] is True
        # A different authenticated scope cannot read the revoked device's receipt.
        recovered = await local(
            local_bridge,
            "remote.operation",
            {
                "operation_id": "self-disable",
                "expected_epoch": PROCESS_EPOCH,
            },
        )
        assert not recovered["found"]


async def test_common_pairing_and_changed_field_receipts_never_replay_ticket_secrets(
    local_bridge,
):
    async with managed(local_bridge) as owner:
        events = []
        local_bridge.service.add_event_listener(events.append)
        before = await local(local_bridge, "remote.status")
        payload = {
            "operation_id": "configured",
            "expected_epoch": PROCESS_EPOCH,
            "expected_revision": before["revision"],
            "patch": {"public_origin": ORIGIN},
        }
        saved = await local(local_bridge, "remote.configure", payload)
        assert owner._reconcile_task is not None
        await owner._reconcile_task
        replay = await local(local_bridge, "remote.configure", payload)
        assert replay == saved
        assert owner.status()["port"] == before["port"]
        ticket = await local(
            local_bridge,
            "remote.pairing.create",
            {
                "operation_id": "pairing",
                "expected_epoch": PROCESS_EPOCH,
            },
        )
        await asyncio.sleep(0)
        assert ticket["pairing_id"]
        secret = ticket["pairing_url"].split("#")[1]
        assert secret not in json.dumps(events)
        receipt = await local(
            local_bridge,
            "remote.operation",
            {
                "operation_id": "pairing",
                "expected_epoch": PROCESS_EPOCH,
            },
        )
        assert receipt["found"] and "pairing_url" not in json.dumps(receipt)
        duplicate = await local_bridge.invoke(
            {
                "id": "duplicate",
                "method": "remote.pairing.create",
                "payload": {"operation_id": "pairing", "expected_epoch": PROCESS_EPOCH},
            },
            caller=ClientCaller.local_owner(),
        )
        assert duplicate.error is not None
        assert owner._pairing_id == ticket["pairing_id"]


async def test_same_revision_probe_is_singleflight_and_late_result_keeps_original_revision(
    local_bridge, monkeypatch
):
    async with managed(local_bridge) as owner:
        entered, release = asyncio.Event(), asyncio.Event()
        calls = []

        async def probe():
            calls.append(owner.origin)
            entered.set()
            await release.wait()
            return {
                "ok": True,
                "message": "checked",
                "checked_at": "2026-12-04T00:00:00+00:00",
            }

        monkeypatch.setattr(owner, "check_connection", probe)
        joined = asyncio.Event()
        admitted = 0
        original_check = owner.management._check

        async def check(payload):
            nonlocal admitted
            admitted += 1
            if admitted == 2:
                joined.set()
            return await original_check(payload)

        monkeypatch.setattr(owner.management, "_check", check)
        revision = owner.management.revision
        request = {"expected_epoch": PROCESS_EPOCH, "expected_revision": revision}
        first = asyncio.create_task(
            local(local_bridge, "remote.check", {**request, "attempt_id": "one"})
        )
        await entered.wait()
        second = asyncio.create_task(
            local(local_bridge, "remote.check", {**request, "attempt_id": "two"})
        )
        await joined.wait()
        owner.management.changed("configuration")
        release.set()
        one, two = await asyncio.gather(first, second)
        assert calls == [ORIGIN]
        assert not one["ok"] and not two["ok"]
        assert one["revision"] == two["revision"] == revision
        assert {one["attempt_id"], two["attempt_id"]} == {"one", "two"}
