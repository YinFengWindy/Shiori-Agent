"""The real socket authenticates and consumes native packets before business dispatch."""

import asyncio
import json
from contextlib import asynccontextmanager

import pytest
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

from client_api.native_channel import NativeChannelUnavailable, NativeParentChannel
from client_api.server import LocalClientServer


@asynccontextmanager
async def parent_socket(endpoint, *, sequence=1, capability=None):
    async with connect(endpoint["url"], proxy=None) as socket:
        bootstrap = endpoint["native"]
        await socket.send(
            json.dumps(
                {
                    "type": "auth",
                    "token": endpoint["token"],
                    "native": {
                        "protocol": 1,
                        "capability": capability or bootstrap["capability"],
                        "host_epoch": bootstrap["expected_host_epoch"],
                        "registration_seq": sequence,
                        "descriptor": {
                            "platform": "win32",
                            "version": "1.2.3",
                            "capabilities": ["backend.restart"],
                        },
                    },
                }
            )
        )
        ready = json.loads(await socket.recv())
        yield socket, ready


@pytest.fixture
async def native_endpoint(local_bridge):
    local_bridge.native_parent = NativeParentChannel(
        "actual-main-epoch", local_bridge.service.publish_event
    )
    server = LocalClientServer(local_bridge)
    try:
        yield await server.start()
    finally:
        await server.aclose()


async def test_business_credential_cannot_register_or_publish_native_state(
    native_endpoint, local_bridge
):
    async with connect(native_endpoint["url"], proxy=None) as socket:
        await socket.send(
            json.dumps({"type": "auth", "token": native_endpoint["token"]})
        )
        ready = json.loads(await socket.recv())
        assert "native" not in ready
        await socket.send(json.dumps({"type": "native.state"}))
        with pytest.raises(ConnectionClosed):
            await socket.recv()
    with pytest.raises(ConnectionClosed):
        async with parent_socket(native_endpoint, capability=native_endpoint["token"]):
            pytest.fail("ordinary credential must not register the parent")
    assert local_bridge.native_parent.summary() is None


async def test_native_reply_is_correlated_before_any_business_dispatch(
    native_endpoint, local_bridge
):
    async with parent_socket(native_endpoint) as (socket, ready):
        owner = local_bridge.native_parent
        lease = owner.require_target(
            ready["native"]["host_ref"], ready["native"]["host_epoch"]
        )
        pending = asyncio.create_task(owner.request(lease, "host.status", {}))
        request = json.loads(await socket.recv())
        assert request["type"] == "native.request"
        reply = {**request, "type": "native.reply"}
        reply.pop("params")
        reply["result"] = {
            "host_epoch": "actual-main-epoch",
            "revision": 0,
            "current_version": "1.2.3",
            "latest_version": None,
            "phase": "idle",
            "progress": 0,
            "error_code": None,
            "error_phase": None,
        }
        await socket.send(json.dumps(reply))
        async with asyncio.timeout(2):
            result = await pending
        assert result.result.current_version == "1.2.3"
        event = json.loads(await socket.recv())
        assert event["method"] == "instance.host.updated"
        assert "native" not in json.dumps(event)
        # A valid reply with a different pending action is still a protocol
        # violation, and must not complete a potentially sent mutation.
        pending = asyncio.create_task(
            owner.request(
                lease,
                "backend.restart",
                {},
                caller_scope="device:test",
                operation_id="restart-1",
                fingerprint="f" * 64,
            )
        )
        request = json.loads(await socket.recv())
        reply["request_id"] = request["request_id"]
        await socket.send(json.dumps(reply))
        with pytest.raises(ConnectionClosed):
            await socket.recv()
        with pytest.raises(NativeChannelUnavailable) as lost:
            await pending
        assert lost.value.sent


async def test_replacement_only_settles_old_lease_and_host_ref_survives_backend_epoch(
    native_endpoint, local_bridge
):
    owner = local_bridge.native_parent
    async with parent_socket(native_endpoint) as (old_socket, old_ready):
        old = owner.require_target(old_ready["native"]["host_ref"], "actual-main-epoch")
        pending = asyncio.create_task(owner.request(old, "host.status", {}))
        await old_socket.recv()
        async with parent_socket(native_endpoint, sequence=2) as (_new_socket, ready):
            with pytest.raises(NativeChannelUnavailable):
                await pending
            assert ready["native"]["lease_id"] != old_ready["native"]["lease_id"]
            assert ready["native"]["host_ref"] == old_ready["native"]["host_ref"]
            owner.disconnect(old)
            assert owner.summary() is not None
            with pytest.raises(ConnectionClosed):
                async with parent_socket(native_endpoint, sequence=1):
                    pytest.fail("old registration sequence cannot replace current")
            replacement = NativeParentChannel("actual-main-epoch", lambda _: None)
            assert replacement._host_ref == ready["native"]["host_ref"]
