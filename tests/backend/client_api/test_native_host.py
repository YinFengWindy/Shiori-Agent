"""Public confirmation uses actual backend activity and exact authenticated native replies."""

import asyncio
import json
from contextlib import asynccontextmanager

from websockets.exceptions import ConnectionClosed

from client_api.caller import ClientCaller
from client_api.native_channel import NativeParentChannel
from client_api.native_host import InstanceHostControl
from client_api.server import LocalClientServer
from desktop_bridge.operation_context import PROCESS_EPOCH
from tests.backend.client_api.test_native_channel import parent_socket


@asynccontextmanager
async def registered_parent(bridge):
    bridge.native_parent = NativeParentChannel(
        "actual-main-epoch", bridge.service.publish_event
    )
    bridge.instance_control = InstanceHostControl(bridge)
    bridge.resource_leases.native_parent = bridge.native_parent
    server = LocalClientServer(bridge)
    actions = []
    try:
        endpoint = await server.start()
        async with parent_socket(endpoint) as (socket, ready):
            target = {
                "host_ref": ready["native"]["host_ref"],
                "expected_host_epoch": "actual-main-epoch",
            }

            async def respond():
                try:
                    async for raw in socket:
                        frame = json.loads(raw)
                        if frame.get("type") != "native.request":
                            continue
                        request = dict(frame)
                        params = request.pop("params")
                        reply = {**request, "type": "native.reply"}
                        if frame["action"] == "host.status":
                            reply["result"] = {
                                "host_epoch": "actual-main-epoch",
                                "revision": 1,
                                "current_version": "1.2.3",
                                "latest_version": None,
                                "phase": "idle",
                                "progress": 0,
                                "error_code": None,
                                "error_phase": None,
                            }
                        elif frame["action"] == "operation.read":
                            reply.update(params)
                            reply["result"] = {
                                "operation_id": params["operation_id"],
                                "outcome": "handed_off",
                            }
                        else:
                            actions.append(frame)
                            reply["result"] = {
                                "operation_id": frame["operation_id"],
                                "outcome": "accepted",
                            }
                        await socket.send(json.dumps(reply))
                except ConnectionClosed:
                    pass

            task = asyncio.create_task(respond())
            try:
                yield target, actions
            finally:
                await socket.close()
                await task
    finally:
        await server.aclose()


async def invoke(bridge, method, payload=None, *, device=None):
    return await bridge.invoke(
        {"id": method, "method": method, "payload": payload or {}},
        caller=(
            ClientCaller.paired_owner(device, lambda: None)
            if device
            else ClientCaller.local_owner()
        ),
    )


async def test_public_host_approval_covers_handoff_activity_without_rewriting_original_identity(
    local_bridge,
):
    async with registered_parent(local_bridge) as (target, actions):
        prepare = {
            **target,
            "expected_epoch": PROCESS_EPOCH,
            "operation_id": "restart-original",
            "action": "backend.restart",
        }
        confirmed = await invoke(
            local_bridge, "instance.host.prepare", prepare, device="phone"
        )
        assert confirmed.error is None
        first = confirmed.payload
        # The query itself must not invalidate its own activity revision.
        unchanged = await invoke(
            local_bridge, "instance.host.prepare", prepare, device="phone"
        )
        assert unchanged.payload["activity_revision"] == first["activity_revision"]
        entered, release = asyncio.Event(), asyncio.Event()

        async def accepted_config():
            entered.set()
            await release.wait()

        local_bridge._dispatcher.submit(
            {"method": "plugin.config.patchLocal"}, accepted_config
        )
        await entered.wait()
        fresh = local_bridge.instance_control.activity()
        assert fresh.revision != first["activity_revision"]
        assert any(item.kind == "transaction" for item in fresh.items)
        payload = {
            **target,
            "expected_epoch": PROCESS_EPOCH,
            "operation_id": "restart-original",
            "confirmation_ref": first["confirmation_ref"],
            "activity_revision": first["activity_revision"],
            "approval": "current_and_handoff",
        }
        try:
            wrong_scope = await invoke(
                local_bridge,
                "instance.host.backend.restart",
                payload,
                device="other-phone",
            )
            assert wrong_scope.payload["outcome"] == "rejected" and not actions
            sent = await invoke(
                local_bridge, "instance.host.backend.restart", payload, device="phone"
            )
            assert sent.error is None and sent.payload["outcome"] == "accepted"
            replay = await invoke(
                local_bridge, "instance.host.backend.restart", payload, device="phone"
            )
            assert replay.payload == sent.payload and len(actions) == 1
            original = actions[0]
            assert original["caller_scope"] == "device:phone"
            assert original["operation_id"] == "restart-original"
            # Original confirmation identity stays in the fingerprint, while the
            # actual execution-time observation records the newer active work.
            memo = local_bridge.instance_control._attempts[
                ("device:phone", "restart-original")
            ]
            assert memo["execution_activity_revision"] == fresh.revision
            assert memo["fingerprint"] == original["fingerprint"]
        finally:
            release.set()


async def test_instance_info_and_operation_read_use_live_host_and_authenticated_caller(
    local_bridge,
):
    async with registered_parent(local_bridge) as (target, actions):
        info = await invoke(local_bridge, "instance.info", device="phone")
        assert info.error is None
        assert info.payload["connection"] == {
            "authority": "paired_owner",
            "device_id": "phone",
        }
        assert info.payload["host"]["host_epoch"] == "actual-main-epoch"
        assert info.payload["host"]["version"] == "1.2.3"
        assert info.payload["backend"]["build_id"] is None
        restored = await invoke(
            local_bridge,
            "instance.host.operation",
            {**target, "operation_id": "original"},
            device="phone",
        )
        assert restored.error is None and restored.payload["outcome"] == "handed_off"
        changed = await invoke(
            local_bridge,
            "instance.host.operation",
            {
                **target,
                "expected_host_epoch": "new-main",
                "operation_id": "original",
            },
            device="phone",
        )
        assert changed.payload["outcome"] == "unknown" and not actions
