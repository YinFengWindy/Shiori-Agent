"""Public HTTP and WebSocket routes enforce live device authority."""

import asyncio
import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import pytest
from starlette.websockets import WebSocket
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

from client_api.access import AccessDenied, COOKIE_NAME
from client_api.gateway import RemoteGateway
from client_api.remote_server import create_remote_app
from tests.backend.client_api.test_access import ORIGIN, pair, remote_socket, running
from tests.backend.client_api.test_gateway import create_role


def _notifications(controller, token, *, origin=ORIGIN, proto="https"):
    # Use the public authority with a direct loopback hop, as after tunnel TLS.
    headers = {"X-Forwarded-Proto": proto}
    if token is not None:
        headers["Cookie"] = f"{COOKIE_NAME}={token}"
    return connect(
        "ws://shiori.example.com/api/notifications/ws",
        host="127.0.0.1",
        port=controller.status()["port"],
        proxy=None,
        origin=origin,
        additional_headers=headers,
    )


async def _text_frame(connection):
    frame = await asyncio.wait_for(connection.recv(), 2)
    assert isinstance(frame, str)
    return json.loads(frame)


async def _assert_detached(controller):
    async with asyncio.timeout(2):
        while controller._connections or controller._leases:
            await asyncio.sleep(0.01)


async def test_notification_health_uses_session_identity_and_never_receives_chat(
    tmp_path,
):
    async with running(tmp_path) as (controller, client, _, service):
        token, _, _ = await pair(controller, client)
        session = await client.get(
            "/api/session", headers={"Cookie": f"{COOKIE_NAME}={token}"}
        )
        assert session.status_code == 200
        identity = session.json()
        assert not identity["device"]["online"]
        async with _notifications(controller, token) as companion:
            assert await _text_frame(companion) == {
                "type": "ready",
                "protocol": 1,
                "instance_id": identity["instance_id"],
                "device_id": identity["device"]["id"],
            }
            assert not service.listeners
            assert controller.status()["devices"][0]["online"]
            (lease,) = controller._leases
            controller._leases[lease] -= 25
            before = controller._leases[lease]
            async with remote_socket(controller, token) as chat:
                await service.publish(
                    {"method": "chat.delta", "payload": {"content_delta": "private"}}
                )
                assert (await _text_frame(chat))["method"] == "chat.delta"
                await companion.send('{"type":"ping"}')
                assert await _text_frame(companion) == {"type": "pong"}
                assert controller._leases[lease] > before
        await _assert_detached(controller)
        assert not controller.status()["devices"][0]["online"]


async def test_notifications_require_proxy_origin_cookie_and_a_shared_slot(tmp_path):
    async with running(tmp_path) as (controller, client, _, _):
        token, paired, _ = await pair(controller, client)
        for credential, headers in (
            (None, {}),
            (token, {"origin": None}),
            (token, {"origin": "https://other.example.com"}),
            (token, {"proto": "http"}),
        ):
            with pytest.raises(InvalidStatus) as denied:
                async with _notifications(controller, credential, **headers):
                    pytest.fail("unauthorized notification socket accepted")
            assert denied.value.response.status_code == 403
        await _assert_detached(controller)

        # Exhaust the shared budget with other sockets, not expired grants.
        device_id = paired.json()["device"]["id"]
        slots = [controller.attach(device_id)[0] for _ in range(31)]
        try:
            async with remote_socket(controller, token):
                with pytest.raises(InvalidStatus) as busy:
                    async with _notifications(controller, token):
                        pytest.fail("notification socket bypassed the shared limit")
                assert busy.value.response.status_code == 403
                session = await client.get(
                    "/api/session", headers={"Cookie": f"{COOKIE_NAME}={token}"}
                )
                assert session.status_code == 200
                controller.detach(slots.pop())
                async with _notifications(controller, token) as companion:
                    assert (await _text_frame(companion))["device_id"] == device_id
        finally:
            for slot in slots:
                controller.detach(slot)
        await _assert_detached(controller)


async def test_notifications_reject_non_heartbeat_frames_without_dispatch(tmp_path):
    async with running(tmp_path) as (controller, client, gateway, _):
        token, _, _ = await pair(controller, client)
        for invalid in (
            b'{"type":"ping"}',
            '{"type":',
            '{"type":"ping","payload":{}}',
            '{"type":"chat","type":"ping"}',
            '{"id":"write","method":"chat.send","payload":{}}',
        ):
            async with _notifications(controller, token) as companion:
                await _text_frame(companion)
                await companion.send(invalid)
                with pytest.raises(ConnectionClosed):
                    await _text_frame(companion)
            await _assert_detached(controller)
        assert not gateway.executed


async def test_revoking_an_idle_companion_closes_it_before_the_next_ping(tmp_path):
    async with running(tmp_path) as (controller, client, _, _):
        token, paired, _ = await pair(controller, client)
        async with _notifications(controller, token) as companion:
            await _text_frame(companion)
            controller.revoke(paired.json()["device"]["id"])
            with pytest.raises(ConnectionClosed):
                await _text_frame(companion)
        await _assert_detached(controller)
        session = await client.get(
            "/api/session", headers={"Cookie": f"{COOKIE_NAME}={token}"}
        )
        assert session.status_code == 401
        with pytest.raises(InvalidStatus) as denied:
            async with _notifications(controller, token):
                pytest.fail("revoked companion reconnected")
        assert denied.value.response.status_code == 403


async def test_companion_rechecks_an_expired_grant_before_pong(tmp_path):
    async with running(tmp_path) as (controller, client, _, _):
        token, _, _ = await pair(controller, client)
        async with _notifications(controller, token) as companion:
            await _text_frame(companion)
            controller._state["devices"][0]["expires_at"] = (
                datetime.now(UTC) - timedelta(seconds=1)
            ).isoformat()
            await companion.send('{"type":"ping"}')
            with pytest.raises(ConnectionClosed):
                await _text_frame(companion)
        await _assert_detached(controller)


async def test_silent_companion_loses_its_lease(tmp_path, monkeypatch):
    monkeypatch.setattr("client_api.remote_server.NOTIFICATION_IDLE_SECONDS", 0.1)
    async with running(tmp_path) as (controller, client, _, _):
        token, _, _ = await pair(controller, client)
        async with _notifications(controller, token) as companion:
            await _text_frame(companion)
            with pytest.raises(ConnectionClosed):
                await _text_frame(companion)
        await _assert_detached(controller)


async def test_stalled_companion_write_cannot_pin_a_lease(tmp_path, monkeypatch):
    blocked = asyncio.Event()
    send = WebSocket.send

    async def stall(self, message):
        if message["type"] == "websocket.send":
            blocked.set()
            await asyncio.Event().wait()
        await send(self, message)

    monkeypatch.setattr(WebSocket, "send", stall)
    monkeypatch.setattr("client_api.remote_server.SOCKET_WRITE_SECONDS", 0.1)
    async with running(tmp_path) as (controller, client, _, _):
        token, _, _ = await pair(controller, client)
        async with _notifications(controller, token) as companion:
            await asyncio.wait_for(blocked.wait(), 2)
            with pytest.raises(ConnectionClosed):
                await _text_frame(companion)
        await _assert_detached(controller)


async def test_http_upload_and_resource_download_use_same_owned_file_then_stop_on_revocation(
    local_bridge,
):
    await create_role(local_bridge)
    gateway = RemoteGateway(local_bridge)
    origin = "https://shiori.example.com"
    calls, revoke_at = 0, 0

    def authorize(token):
        nonlocal calls
        calls += 1
        if token != "test-cookie" or revoke_at and calls >= revoke_at:
            raise AccessDenied("revoked")
        return {"id": "test-device"}

    controller = SimpleNamespace(
        origin=origin,
        gateway=gateway,
        bridge=local_bridge,
        require_enabled=lambda: None,
        authenticate=authorize,
    )
    app = create_remote_app(controller)
    headers = {
        "host": "shiori.example.com",
        "x-forwarded-proto": "https",
        "origin": origin,
        "cookie": f"{COOKIE_NAME}=test-cookie",
        "content-type": "text/plain",
    }
    content = b"managed document\n" * 12000
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url=origin
    ) as client:
        prepared = await client.post(
            "/api/uploads?purpose=chat&role_id=mira&name=notes.txt",
            headers=headers,
            content=content,
        )
        assert prepared.status_code == 201
        attachment = prepared.json()
        assert attachment["resource"]["kind"] == "file"
        resource_url = attachment["resource"]["url"]
        response = await client.get(resource_url, headers=headers)
        assert response.status_code == 200 and response.content == content
        assert response.headers["content-type"].startswith("text/plain")
        assert response.headers["content-disposition"].startswith("attachment;")
    calls, revoke_at = 0, 6
    delivered = bytearray()

    async def receive():
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(message):
        if message["type"] == "http.response.body":
            delivered.extend(message.get("body", b""))

    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.4"},
        "method": "GET",
        "scheme": "https",
        "path": resource_url,
        "raw_path": resource_url.encode(),
        "query_string": b"",
        "root_path": "",
        "http_version": "1.1",
        "server": ("shiori.example.com", 443),
        "client": ("127.0.0.1", 1000),
        "headers": [(key.encode(), value.encode()) for key, value in headers.items()],
    }
    with pytest.raises(AccessDenied):
        await app(scope, receive, send)
    assert len(delivered) == 64 * 1024 and bytes(delivered) == content[: 64 * 1024]
