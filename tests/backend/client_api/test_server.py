"""Exercise the actual local WebSocket boundary and shared settings transaction."""

import asyncio
import json
from contextlib import asynccontextmanager

import pytest
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

from client_api.server import LocalClientServer


@asynccontextmanager
async def connection(endpoint, **kwargs):
    async with connect(endpoint["url"], proxy=None, **kwargs) as socket:
        await socket.send(json.dumps({"type": "auth", "token": endpoint["token"]}))
        ready = json.loads(await socket.recv())
        assert ready["type"] == "ready" and ready["protocol"] == 1
        assert ready["client_api_version"] == 2 and ready["watermark"] == 0
        assert ready["connection_id"] and ready["epoch"]
        yield socket


async def response(socket):
    async with asyncio.timeout(5):
        while True:
            frame = json.loads(await socket.recv())
            if frame.get("type") == "response":
                return frame


@pytest.fixture
async def local_endpoint(local_bridge):
    server = LocalClientServer(local_bridge)
    try:
        yield await server.start()
    finally:
        await server.aclose()


async def test_authentication_and_browser_origin_are_checked_before_dispatch(
    local_endpoint,
):
    async with connect(local_endpoint["url"], proxy=None) as socket:
        await socket.send(json.dumps({"id": "bypass", "method": "roles.list"}))
        with pytest.raises(ConnectionClosed) as failure:
            await socket.recv()
        assert failure.value.rcvd.code == 1008
    async with connect(local_endpoint["url"], proxy=None) as socket:
        await socket.send(json.dumps({"type": "auth", "token": "wrong-token"}))
        with pytest.raises(ConnectionClosed):
            await socket.recv()
    with pytest.raises(InvalidStatus) as rejected:
        async with connection(local_endpoint, origin="https://untrusted.example"):
            pytest.fail("a web page must not reach the trusted local transport")
    assert rejected.value.response.status_code == 403
    async with connection(local_endpoint) as socket:
        await socket.send(json.dumps({"id": "healthy", "method": "health"}))
        assert (await response(socket))["payload"]["ok"] is True


async def test_connections_share_settings_transaction_and_survive_peer_disconnect(
    local_bridge, local_endpoint
):
    async with (
        connection(local_endpoint) as first,
        connection(local_endpoint) as second,
    ):
        status = local_bridge.service.status()
        for socket, operation in ((first, "first"), (second, "second")):
            await socket.send(
                json.dumps(
                    {
                        "id": operation,
                        "method": "runtime.apply",
                        "payload": {
                            "operation_id": operation,
                            "expected_generation": status["generation"],
                            "config_toml": status["config_toml"]
                            + "\n[desktop.chat]\nstreaming_enabled = true\n"
                            + f"# {operation}\n",
                        },
                    }
                )
            )
        responses = await asyncio.gather(response(first), response(second))
        successes = [result for result in responses if not result["error"]]
        errors = [result["error"] for result in responses if result["error"]]
        assert len(successes) == len(errors) == 1
        assert errors[0]["code"] == "runtime_generation_conflict"
        await first.close()
        await second.send(json.dumps({"id": "still-alive", "method": "runtime.status"}))
        assert (await response(second))["payload"]["generation"] == status[
            "generation"
        ] + 1
    async with connection(local_endpoint) as third:
        await third.send(json.dumps({"id": "reconnected", "method": "health"}))
        assert (await response(third))["payload"]["ok"] is True


async def test_local_and_paired_owners_share_business_admission_without_private_authority(
    local_bridge, local_endpoint, monkeypatch
):
    """Actual sockets agree on input/errors, while a device cannot become owner IPC."""
    import httpx

    from client_api.access import RemoteAccessController
    from tests.backend.client_api.test_access import (
        HEADERS,
        ORIGIN,
        pair,
        remote_socket,
        unused_port,
    )
    from tests.backend.client_api.test_gateway import create_role

    await create_role(local_bridge, description="x" * (2 * 1024 * 1024 + 1))
    controller = RemoteAccessController(
        local_bridge, local_bridge.runtime.session_manager.workspace
    )
    await controller.handle(
        "remote.configure",
        {"enabled": True, "public_origin": ORIGIN, "port": unused_port()},
    )
    try:
        async with httpx.AsyncClient(
            base_url=controller.status()["local_url"], headers=HEADERS, trust_env=False
        ) as http:
            token, _, _ = await pair(controller, http)
            async with (
                connection(local_endpoint, max_size=None) as local,
                remote_socket(controller, token, max_size=None) as remote,
            ):
                catalog = {"id": "catalog", "method": "roles.list", "payload": {}}
                await local.send(json.dumps(catalog))
                await remote.send(json.dumps(catalog))
                local_roles, remote_roles = await asyncio.gather(
                    response(local), response(remote)
                )
                assert local_roles["error"] is None and remote_roles["error"] is None
                assert local_roles["payload"] == remote_roles["payload"]
                assert (
                    len(remote_roles["payload"]["roles"][0]["description"])
                    > 2 * 1024 * 1024
                )
                from client_api import frames

                with monkeypatch.context() as budget:
                    budget.setattr(frames, "MAX_OUTBOUND_BYTES", 1024)
                    await local.send(json.dumps(catalog))
                    await remote.send(json.dumps(catalog))
                    for oversized in await asyncio.gather(
                        response(local), response(remote)
                    ):
                        assert (
                            oversized["id"] == "catalog"
                            and oversized["method"] == "roles.list"
                        )
                        assert oversized["error"]["code"] == "response_too_large"
                        assert "request_outcome" not in oversized["error"]["details"]

                # A strict cursor contract rejects the same coercion on both paths.
                invalid = {
                    "id": "invalid",
                    "method": "session.messagesPage",
                    "payload": {"role_id": "mira", "limit": "50"},
                }
                await local.send(json.dumps(invalid))
                await remote.send(json.dumps(invalid))
                local_error = (await response(local))["error"]
                remote_error = (await response(remote))["error"]
                assert local_error == remote_error
                assert local_error["code"] == "invalid_request"
                assert local_error["details"] == {"request_outcome": "rejected"}

                missing = {
                    "id": "missing",
                    "method": "session.sync",
                    "payload": {"role_id": "absent"},
                }
                await local.send(json.dumps(missing))
                await remote.send(json.dumps(missing))
                assert (await response(local))["error"]["code"] == "role_not_found"
                assert (await response(remote))["error"]["code"] == "role_not_found"

                cancel = {
                    "id": "cancel",
                    "method": "chat.cancel",
                    "payload": {"role_id": "mira", "turn_id": "finished"},
                }
                await local.send(json.dumps(cancel))
                await remote.send(json.dumps(cancel))
                assert (await response(local))["payload"]["session_key"] == "role:mira"
                assert (await response(remote))["payload"]["session_key"] == "role:mira"

                await remote.send(
                    json.dumps(
                        {
                            "id": "spoof",
                            "method": "runtime.status",
                            "payload": {},
                            "authority": "local_owner",
                        }
                    )
                )
                forbidden = await response(remote)
                assert forbidden["error"]["code"] == "forbidden"
                assert not forbidden["payload"]

                await local_bridge.service.publish_event(
                    {
                        "id": "private",
                        "type": "event",
                        "method": "private.test",
                        "payload": {},
                    }
                )
                private = json.loads(await local.recv())
                assert (
                    private["method"] == "private.test" and "watermark" not in private
                )
                await local_bridge.service.publish_event(
                    {
                        "id": "uncached",
                        "type": "event",
                        "method": "roles.updated",
                        "payload": {"role_id": "uncached"},
                    }
                )
                local_event, remote_event = await asyncio.gather(
                    local.recv(), remote.recv()
                )
                local_event, remote_event = json.loads(local_event), json.loads(
                    remote_event
                )
                assert local_event["watermark"] == remote_event["watermark"] == 1
                assert local_event["epoch"] == remote_event["epoch"]
                assert local_event["connection_id"] != remote_event["connection_id"]

                original = local_bridge.service.handle
                entered, release = asyncio.Event(), asyncio.Event()
                waiting = 0

                async def hold_sync(request, **kwargs):
                    nonlocal waiting
                    if request["method"] == "session.sync":
                        waiting += 1
                        if waiting == 2:
                            entered.set()
                        await release.wait()
                    return await original(request, **kwargs)

                with monkeypatch.context() as holding:
                    holding.setattr(local_bridge.service, "handle", hold_sync)
                    sync = {
                        "id": "observed",
                        "method": "session.sync",
                        "payload": {"role_id": "mira"},
                    }
                    await local.send(json.dumps(sync))
                    await remote.send(json.dumps(sync))
                    await asyncio.wait_for(entered.wait(), 3)
                    await local_bridge.service.publish_event(
                        {
                            "id": "during-sync",
                            "type": "event",
                            "method": "roles.updated",
                            "payload": {},
                        }
                    )
                    release.set()
                    snapshots = await asyncio.gather(response(local), response(remote))
                for snapshot, event in zip(snapshots, (local_event, remote_event)):
                    assert snapshot["error"] is None
                    assert snapshot["payload"]["watermark"] == 1
                    assert snapshot["payload"]["observed_watermark"] == 2
                    assert (
                        snapshot["payload"]["connection_id"] == event["connection_id"]
                    )
                    assert snapshot["payload"]["epoch"] == event["epoch"]

                # Business text no longer has a new character cap; the paired
                # transport still rejects oversized frames before any write.
                from client_api.remote_server import MAX_MESSAGE_BYTES

                await remote.send(
                    json.dumps(
                        {
                            "id": "oversized",
                            "method": "chat.send",
                            "payload": {
                                "role_id": "mira",
                                "content": "x" * (MAX_MESSAGE_BYTES + 1),
                                "operation_id": "oversized",
                            },
                        }
                    )
                )
                with pytest.raises(ConnectionClosed):
                    await remote.recv()
                store = local_bridge.runtime.session_manager._store
                assert store.count_messages("role:mira") == 0
    finally:
        await controller.aclose()


async def test_local_owner_preserves_long_text_and_full_quote(
    local_bridge, local_endpoint, monkeypatch
):
    """Unifying requests must not discard formerly supported Windows content."""
    from tests.backend.client_api.test_gateway import create_role

    await create_role(local_bridge)
    service = local_bridge.service._current.service
    monkeypatch.setattr(service, "model_resolver", None)

    async def finished_turn(**_kwargs):
        return None

    monkeypatch.setattr(service.chat_service, "run_chat_turn", finished_turn)
    content, quote = "long text " * 4000, "quoted text " * 1000
    async with connection(local_endpoint) as local:
        await local.send(
            json.dumps(
                {
                    "id": "long-message",
                    "method": "chat.send",
                    "payload": {
                        "role_id": "mira",
                        "content": content.strip(),
                        "reply_to_content": quote.strip(),
                        "operation_id": "long-message",
                    },
                }
            )
        )
        result = await response(local)
    assert result["error"] is None
    store = service.session_manager._store
    receipt = store.chat_operation("local", "long-message")
    assert receipt is not None
    message = store.get_message(receipt["message_id"])
    assert message["content"] == content.strip()
    assert message["metadata"]["reply_to_content"] == quote.strip()
    await asyncio.gather(*(turn.task for turn in service.chat_service._turns))


async def test_oversized_business_events_close_both_connections_explicitly(
    local_bridge, local_endpoint, monkeypatch
):
    """A missing event ends the connection so recovery cannot accept a hidden gap."""
    import httpx
    from client_api import frames
    from client_api.access import RemoteAccessController
    from tests.backend.client_api.test_access import (
        HEADERS,
        ORIGIN,
        pair,
        remote_socket,
        unused_port,
    )
    from tests.backend.client_api.test_gateway import create_role

    await create_role(local_bridge)
    controller = RemoteAccessController(
        local_bridge, local_bridge.runtime.session_manager.workspace
    )
    await controller.handle(
        "remote.configure",
        {"enabled": True, "public_origin": ORIGIN, "port": unused_port()},
    )
    try:
        async with httpx.AsyncClient(
            base_url=controller.status()["local_url"], headers=HEADERS, trust_env=False
        ) as http:
            token, _, _ = await pair(controller, http)
            async with (
                connection(local_endpoint) as local,
                remote_socket(controller, token) as remote,
            ):
                with monkeypatch.context() as budget:
                    budget.setattr(frames, "MAX_OUTBOUND_BYTES", 256)
                    await local_bridge.service.publish_event(
                        {
                            "id": "oversized-event",
                            "type": "event",
                            "method": "chat.delta",
                            "payload": {
                                "session_key": "role:mira",
                                "turn_id": "t",
                                "content_delta": "x" * 300,
                                "thinking_delta": "",
                            },
                        }
                    )
                    for socket in (local, remote):
                        with pytest.raises(ConnectionClosed) as closed:
                            await socket.recv()
                        assert closed.value.rcvd.code == 1009
            async with (
                connection(local_endpoint) as local,
                remote_socket(controller, token) as remote,
            ):
                for socket in (local, remote):
                    await socket.send(
                        json.dumps(
                            {
                                "id": "recover",
                                "method": "session.sync",
                                "payload": {"role_id": "mira"},
                            }
                        )
                    )
                    snapshot = await response(socket)
                    assert snapshot["error"] is None
                    assert snapshot["payload"]["watermark"] == 0
                    assert snapshot["payload"]["observed_watermark"] == 0
    finally:
        await controller.aclose()
