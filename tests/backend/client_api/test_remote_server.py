"""Public HTTP and WebSocket routes enforce live device authority."""

import asyncio
import io
import json
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import pytest
from PIL import Image
from starlette.websockets import WebSocket
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

from client_api.access import AccessDenied, COOKIE_NAME, RemoteAccessController
from client_api.caller import ClientCaller
from client_api.gateway import RemoteGateway
from client_api.remote_server import create_remote_app
from desktop_bridge.resource_descriptors import message_resource
from tests.backend.client_api.test_access import (
    HEADERS,
    ORIGIN,
    pair,
    remote_socket,
    running,
    unused_port,
)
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


async def test_notification_requests_only_admit_feed_reads_and_coalesce_wakeups(
    tmp_path,
):
    async with running(tmp_path) as (controller, client, gateway, service):
        token, _, _ = await pair(controller, client)
        async with _notifications(controller, token) as socket:
            await _text_frame(socket)
            request = {"id": "one", "method": "notifications.sync", "payload": {}}
            await socket.send(json.dumps({**request, "type": "request"}))
            assert (await _text_frame(socket))["id"] == request["id"]
            assert gateway.executed == [request]
            await service.publish(
                {"method": "chat.delta", "payload": {"content_delta": "private"}}
            )
            await socket.send('{"type":"ping"}')
            assert await _text_frame(socket) == {"type": "pong"}
            for method in ("session.updated", "notifications.changed"):
                await service.publish(
                    {"method": method, "payload": {"secret": "must-not-leak"}}
                )
                assert await _text_frame(socket) == {"type": "changed"}
        await _assert_detached(controller)
        assert not service.listeners


async def test_revocation_cancels_an_inflight_notification_page(tmp_path):
    async with running(tmp_path) as (controller, client, gateway, service):
        token, paired, _ = await pair(controller, client)
        gateway.release.clear()
        async with _notifications(controller, token) as socket:
            await _text_frame(socket)
            await socket.send(
                json.dumps(
                    {
                        "type": "request",
                        "id": "queued",
                        "method": "notifications.page",
                        "payload": {},
                    }
                )
            )
            await asyncio.wait_for(gateway.waiting.wait(), 2)
            controller.revoke(paired.json()["device"]["id"])
            gateway.release.set()
            with pytest.raises(ConnectionClosed):
                await _text_frame(socket)
        await _assert_detached(controller)
        assert not gateway.executed and not service.listeners


async def test_notifications_reject_non_feed_frames_without_dispatch(tmp_path):
    async with running(tmp_path) as (controller, client, gateway, _):
        token, _, _ = await pair(controller, client)
        for invalid in (
            b'{"type":"ping"}',
            '{"type":"request","id":"a","method":"notifications.read","payload":{}}',
            '{"type":"request","id":"a","method":"chat.send","payload":{}}',
            '{"type":"request","id":"a","method":"notifications.sync","method":"chat.send","payload":{}}',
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


async def test_notification_thumbnail_only_serves_the_current_authorized_cg(
    local_bridge, tmp_path, monkeypatch
):
    await create_role(local_bridge)
    manager = local_bridge.runtime.session_manager
    gateway = RemoteGateway(local_bridge)
    original = tmp_path / "scene.png"
    # A valid CG larger than the original Android download ceiling.
    Image.new("RGB", (2600, 1800), "purple").save(original, compress_level=0)
    session = manager.get_or_create("role:mira")
    session.add_message(
        "assistant", "cg", media=[str(original)], metadata={"scene_cg": True}
    )
    session.add_message("assistant", "ordinary", media=[str(original)])
    manager.save(session)
    cg, ordinary = [
        message_resource(gateway.files.resources, "mira", row["id"], 0, str(original))
        for row in session.messages
    ]
    assert cg.size_bytes and cg.size_bytes > 12 * 1024 * 1024
    revoked = False

    def authorize(token):
        if token != "test-cookie" or revoked:
            raise AccessDenied("revoked")
        return {"id": "test-device"}

    controller = SimpleNamespace(
        origin=ORIGIN,
        gateway=gateway,
        require_enabled=lambda: None,
        authenticate=authorize,
    )
    app = create_remote_app(controller)
    headers = {**HEADERS, "cookie": f"{COOKIE_NAME}=test-cookie"}
    url = f"/api/notification-thumbnails/{cg.id}"
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app), base_url=ORIGIN, headers=headers
    ) as client:
        response = await client.get(url, params={"version": cg.version})
        assert response.status_code == 200, response.text[:120]
        assert response.headers["content-type"] == "image/jpeg"
        assert response.headers["cache-control"] == "no-store"
        assert len(response.content) < 256 * 1024
        with Image.open(io.BytesIO(response.content)) as preview:
            assert preview.size == (600, 326)
            pixel = preview.getpixel((300, 163))
            assert isinstance(pixel, tuple) and pixel[0] > 100
        assert (await client.get(url, params={"version": "old"})).status_code == 404
        assert (
            await client.get(
                f"/api/notification-thumbnails/{ordinary.id}",
                params={"version": ordinary.version},
            )
        ).status_code == 404
        assert (
            await client.get(f"/api/resources/{cg.id}")
        ).content == original.read_bytes()

        save = Image.Image.save

        def revoke_during_encode(*args, **kwargs):
            nonlocal revoked
            save(*args, **kwargs)
            revoked = True

        monkeypatch.setattr(Image.Image, "save", revoke_during_encode)
        denied = await client.get(url, params={"version": cg.version})
        assert (
            denied.status_code == 401
            and denied.headers["content-type"] == "application/json"
        )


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


async def test_paired_companion_replays_a_gap_and_only_withdraws_the_row_read_on_desktop(
    local_bridge,
):
    manager = local_bridge.runtime.session_manager
    controller = RemoteAccessController(local_bridge, manager.workspace)
    local_bridge.set_remote_access(controller)
    await create_role(local_bridge)
    await controller.handle(
        "remote.configure",
        {"enabled": True, "public_origin": ORIGIN, "port": unused_port()},
    )

    async def pull(socket, method, payload):
        await socket.send(
            json.dumps(
                {"id": method, "type": "request", "method": method, "payload": payload}
            )
        )
        reply = await _text_frame(socket)
        assert (
            reply["type"] == "response"
            and reply["id"] == method
            and reply["error"] is None
        ), reply
        return reply["payload"]

    async def desktop(method, payload):
        response = await local_bridge.invoke(
            {"id": "local", "method": method, "payload": payload},
            caller=ClientCaller.local_owner(),
        )
        assert response.error is None, response.error
        return response.payload

    try:
        async with httpx.AsyncClient(
            base_url=controller.status()["local_url"], headers=HEADERS, trust_env=False
        ) as client:
            token, _, _ = await pair(controller, client)
        session = manager.get_or_create("role:mira")
        session.add_message("assistant", "history")
        manager.save(session)
        async with _notifications(controller, token) as phone:
            ready = await _text_frame(phone)
            initial = await pull(phone, "notifications.sync", {})
            assert initial["instance_id"] == ready["instance_id"]
            [baseline] = initial["sessions"]
        session.add_message("assistant", "reply")
        session.add_message("assistant", "followup", proactive=True)
        manager.save(session)
        async with _notifications(controller, token) as phone:
            await _text_frame(phone)
            [head] = (await pull(phone, "notifications.sync", {}))["sessions"]
            scope = {"role_id": "mira", "session_key": session.key}
            query = {
                **scope,
                "generation": head["generation"],
                "after_seq": baseline["head_seq"],
                "through_seq": head["head_seq"],
                "active_ids": [],
            }
            page = await pull(phone, "notifications.page", query)
            assert [item["preview"] for item in page["items"]] == ["reply", "followup"]
            visible = (await desktop("session.messagesPage", {"role_id": "mira"}))[
                "page"
            ]["messages"][1]
            await desktop(
                "notifications.read",
                {
                    **scope,
                    "message_id": visible["id"],
                    "timestamp": visible["timestamp"],
                },
            )
            assert await _text_frame(phone) == {"type": "changed"}
            synced = await pull(
                phone,
                "notifications.page",
                {
                    **query,
                    "active_ids": [row["message_id"] for row in page["items"]],
                    "after_seq": page["scanned_through"],
                },
            )
            assert not synced["items"] and synced["active"] == page["items"][1:]
    finally:
        await controller.aclose()
