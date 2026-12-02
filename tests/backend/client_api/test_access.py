"""Remote grant persistence and withdrawal must gate real HTTP and live sockets."""

import asyncio
import json
import socket
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import httpx
import pytest
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

from client_api.access import AccessDenied, COOKIE_NAME, RemoteAccessController
from client_api.server import LocalClientServer

ORIGIN = "https://shiori.example.com"
HEADERS = {"Host": "shiori.example.com", "X-Forwarded-Proto": "https", "Origin": ORIGIN}


class Service:
    def __init__(self):
        self.listeners = set()

    def invalidate_client_scope(self, scope):
        pass

    def add_event_listener(self, listener, *, plugin_events=True):
        self.listeners.add(listener)

    def remove_event_listener(self, listener):
        self.listeners.discard(listener)

    async def publish(self, event):
        for listener in tuple(self.listeners):
            await listener(event)


class Gateway:
    def __init__(self):
        self.executed = []
        self.waiting = asyncio.Event()
        self.release = asyncio.Event()
        self.release.set()
        self.media = SimpleNamespace(resolve=lambda asset_id: None)

    async def invoke(self, request, *, caller):
        self.waiting.set()
        await self.release.wait()
        caller.recheck()
        self.executed.append(request)
        return {
            "id": request["id"],
            "type": "response",
            "method": request["method"],
            "payload": {"ok": True},
            "error": None,
        }

    def project_event(self, event):
        return event if event.get("method") == "chat.delta" else None


def unused_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


@asynccontextmanager
async def running(tmp_path):
    gateway = Gateway()
    service = Service()
    controller = RemoteAccessController(
        SimpleNamespace(service=service), tmp_path, gateway=gateway
    )
    await controller.handle(
        "remote.configure",
        {"enabled": True, "public_origin": ORIGIN, "port": unused_port()},
    )
    try:
        async with httpx.AsyncClient(
            base_url=controller.status()["local_url"], headers=HEADERS, trust_env=False
        ) as client:
            yield controller, client, gateway, service
    finally:
        await controller.aclose()


async def pair(controller, client):
    invitation = await controller.handle("remote.pairing.create", {})
    ticket = invitation["pairing_url"].split("#")[1]
    response = await client.post(
        "/api/pair", json={"ticket": ticket, "name": "测试手机"}
    )
    assert response.status_code == 200
    token = response.cookies[COOKIE_NAME]
    return token, response, ticket


@asynccontextmanager
async def remote_socket(controller, token, **kwargs):
    # connect generates one Host header. uri uses the configured authority while
    # host/port connect to the real isolated loopback listener.
    async with connect(
        "ws://shiori.example.com/api/ws",
        host="127.0.0.1",
        port=controller.status()["port"],
        proxy=None,
        origin=ORIGIN,
        additional_headers={
            "X-Forwarded-Proto": "https",
            "Cookie": f"{COOKIE_NAME}={token}",
        },
        **kwargs,
    ) as connection:
        ready = json.loads(await connection.recv())
        assert ready["type"] == "ready"
        yield connection


async def test_pair_cookie_and_restart_keep_only_hashed_device_authority(tmp_path):
    async with running(tmp_path) as (controller, client, _, _):
        assert (await client.get("/api/session")).status_code == 401
        token, response, ticket = await pair(controller, client)
        cookie = response.headers["set-cookie"]
        assert all(
            flag in cookie
            for flag in (
                "HttpOnly",
                "Secure",
                "SameSite=strict",
                "Path=/",
                "Max-Age=7776000",
            )
        )
        assert token not in response.text
        assert (
            await client.post("/api/pair", json={"ticket": ticket, "name": "复制"})
        ).status_code == 401
        assert "token_hash" not in json.dumps(controller.status())
        stored = controller.store.path.read_text(encoding="utf-8")
        assert token not in stored and ticket not in stored
        response = await client.get(
            "/api/session", headers={"Cookie": f"{COOKIE_NAME}={token}"}
        )
        assert response.json()["device"]["platform"] == "android"
        instance = response.json()["instance_id"]
    restarted = RemoteAccessController(
        SimpleNamespace(service=Service()), tmp_path, gateway=Gateway()
    )
    await restarted.start()
    try:
        assert restarted.authenticate(token)["name"] == "测试手机"
        assert restarted.status()["instance_id"] == instance
    finally:
        await restarted.aclose()


async def test_revocation_closes_live_socket_and_blocks_waiting_work(tmp_path):
    async with running(tmp_path) as (controller, client, gateway, service):
        token, response, _ = await pair(controller, client)
        device_id = response.json()["device"]["id"]
        async with remote_socket(controller, token) as connection:
            gateway.release.clear()
            await connection.send(
                json.dumps({"id": "queued", "method": "chat.send", "payload": {}})
            )
            await gateway.waiting.wait()
            await controller.handle("remote.devices.revoke", {"device_id": device_id})
            gateway.release.set()
            with pytest.raises(ConnectionClosed):
                await connection.recv()
        assert gateway.executed == []
        assert not service.listeners
        assert (
            await client.get(
                "/api/session", headers={"Cookie": f"{COOKIE_NAME}={token}"}
            )
        ).status_code == 401
        with pytest.raises(InvalidStatus):
            async with remote_socket(controller, token):
                pytest.fail("revoked credentials must not reopen a socket")


async def test_proxy_origin_and_registration_payload_cannot_bypass_pairing(tmp_path):
    async with running(tmp_path) as (controller, client, gateway, _):
        invitation = await controller.handle("remote.pairing.create", {})
        ticket = invitation["pairing_url"].split("#")[1]
        body = {"ticket": ticket, "name": "手机"}
        for changes in (
            {"Host": "attacker.example.com"},
            {"Origin": "https://other.example.com"},
            {"X-Forwarded-Proto": "http"},
            {"Forwarded": "proto=https;host=shiori.example.com"},
        ):
            assert (
                await client.post("/api/pair", json=body, headers=changes)
            ).status_code == 401
        request = client.build_request("POST", "/api/pair", json=body)
        del request.headers["Origin"]
        assert (await client.send(request)).status_code == 401
        assert (
            await client.post("/api/pair", json={**body, "platform": "windows"})
        ).status_code == 400
        assert not gateway.executed
        # Invalid callers did not consume the legitimate owner's ticket.
        assert (await client.post("/api/pair", json=body)).status_code == 200


async def test_disabled_access_retains_devices_but_origin_change_invalidates_them(
    tmp_path,
):
    async with running(tmp_path) as (controller, client, _, _):
        token, _, _ = await pair(controller, client)
        config = {
            "enabled": False,
            "public_origin": ORIGIN,
            "port": controller.status()["port"],
        }
        disabled = await controller.handle("remote.configure", config)
        assert (
            disabled["listener_state"] == "disabled" and len(disabled["devices"]) == 1
        )
        with pytest.raises(AccessDenied):
            controller.authenticate(token)
        await controller.handle("remote.configure", {**config, "enabled": True})
        assert controller.authenticate(token)
        await controller.handle(
            "remote.configure",
            {**config, "enabled": True, "public_origin": "https://new.example.com"},
        )
        with pytest.raises(AccessDenied):
            controller.authenticate(token)
        assert controller.status()["devices"] == []


async def test_failed_revocation_persistence_stops_existing_authority(
    tmp_path, monkeypatch
):
    async with running(tmp_path) as (controller, client, _, _):
        token, response, _ = await pair(controller, client)

        def fail_save(_):
            raise OSError("disk full")

        monkeypatch.setattr(controller.store, "save", fail_save)
        async with remote_socket(controller, token) as connection:
            with pytest.raises(OSError):
                await controller.handle(
                    "remote.devices.revoke",
                    {"device_id": response.json()["device"]["id"]},
                )
            with pytest.raises(ConnectionClosed):
                await connection.recv()
        with pytest.raises(AccessDenied):
            controller.authenticate(token)
        assert controller.status()["listener_state"] == "error"


async def test_expired_tickets_and_expired_credentials_fail_closed(tmp_path):
    async with running(tmp_path) as (controller, client, _, _):
        token, _, _ = await pair(controller, client)
        invitation = await controller.handle("remote.pairing.create", {})
        controller._pairing = (
            controller._pairing[0],
            datetime.now(UTC) - timedelta(seconds=1),
        )
        assert (
            await client.post(
                "/api/pair",
                json={
                    "ticket": invitation["pairing_url"].split("#")[1],
                    "name": "过期",
                },
            )
        ).status_code == 401
        controller._state["devices"][0]["expires_at"] = (
            datetime.now(UTC) - timedelta(seconds=1)
        ).isoformat()
        with pytest.raises(AccessDenied):
            controller.authenticate(token)


async def test_occupied_port_and_corrupt_state_do_not_start_another_listener(
    tmp_path, local_bridge
):
    controller = RemoteAccessController(
        SimpleNamespace(service=Service()), tmp_path, gateway=Gateway()
    )
    with socket.socket() as other:
        other.bind(("127.0.0.1", 0))
        other.listen()
        result = await controller.handle(
            "remote.configure",
            {"enabled": True, "public_origin": ORIGIN, "port": other.getsockname()[1]},
        )
    assert result["listener_state"] == "error"
    assert controller._listener is None
    await controller.aclose()
    persisted = json.loads(controller.store.path.read_text(encoding="utf-8"))
    corrupt_states = [
        {"enabled": True},
        {**persisted, "instance_id": 1},
        {**persisted, "devices": [{"id": 1, "platform": "android"}]},
    ]
    local_server = LocalClientServer(local_bridge)
    endpoint = await local_server.start()
    try:
        async with connect(endpoint["url"], proxy=None) as connection:
            await connection.send(
                json.dumps({"type": "auth", "token": endpoint["token"]})
            )
            assert json.loads(await connection.recv())["type"] == "ready"
            for broken in corrupt_states:
                controller.store.path.write_text(json.dumps(broken), encoding="utf-8")
                damaged = RemoteAccessController(
                    local_bridge, tmp_path, gateway=Gateway()
                )
                await damaged.start()
                assert damaged.status()["listener_state"] == "error"
                assert not damaged.status()["enabled"]
                await connection.send(
                    json.dumps(
                        {"id": "local-health", "method": "health", "payload": {}}
                    )
                )
                response = json.loads(await connection.recv())
                assert response["payload"]["ok"] is True
                await damaged.aclose()
    finally:
        await local_server.aclose()


async def test_private_events_are_dropped_and_disconnect_releases_subscriptions(
    tmp_path,
):
    async with running(tmp_path) as (controller, client, gateway, service):
        token, _, _ = await pair(controller, client)
        async with remote_socket(controller, token) as connection:
            await service.publish(
                {
                    "method": "plugins.communication.call",
                    "payload": {"secret": "private"},
                }
            )
            await service.publish(
                {"method": "chat.delta", "payload": {"content_delta": "hello"}}
            )
            assert (
                json.loads(await connection.recv())["payload"]["content_delta"]
                == "hello"
            )
            await connection.send(
                json.dumps({"id": "read", "method": "roles.list", "payload": {}})
            )
            assert json.loads(await connection.recv())["payload"]["ok"] is True
        async with asyncio.timeout(2):
            while service.listeners:
                await asyncio.sleep(0.01)
        assert not controller._connections


async def test_public_build_is_required_and_only_public_files_are_served(
    tmp_path, monkeypatch
):
    web_root = tmp_path / "web-build"
    monkeypatch.setattr("client_api.web_assets.client_web_root", lambda: web_root)
    async with running(tmp_path) as (_, client, _, _):
        assert (await client.get("/pair")).status_code == 503
        web_root.mkdir()
        (web_root / "index.html").write_text(
            '<script src="/assets/client.js"></script>', encoding="utf-8"
        )
        (web_root / "assets").mkdir()
        (web_root / "assets" / "client.js").write_text(
            'document.title = "Shiori"', encoding="utf-8"
        )
        (web_root / "assets" / "client.js.map").write_text(
            "private source", encoding="utf-8"
        )
        response = await client.get("/pair")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert "script-src 'self';" in response.headers["content-security-policy"]
        assert response.headers["referrer-policy"] == "no-referrer"
        assert (await client.get("/assets/client.js")).status_code == 200
        assert (await client.get("/assets/client.js.map")).status_code == 404
        assert (await client.get("/assets/%2e%2e/private.txt")).status_code == 404
        assert (
            await client.post(
                "/api/pair",
                content=b"x" * 9000,
                headers={"Content-Type": "application/json"},
            )
        ).status_code == 400


async def test_failed_pair_persistence_never_issues_a_cookie(tmp_path, monkeypatch):
    async with running(tmp_path) as (controller, client, _, _):
        invitation = await controller.handle("remote.pairing.create", {})

        def fail_save(_):
            raise OSError("disk full")

        monkeypatch.setattr(controller.store, "save", fail_save)
        response = await client.post(
            "/api/pair",
            json={"ticket": invitation["pairing_url"].split("#")[1], "name": "手机"},
        )
        assert response.status_code == 503
        assert "set-cookie" not in response.headers
        assert controller.status()["devices"] == []
        assert controller._pairing is None


async def test_real_upload_requires_origin_and_owned_cookie_and_revocation_withdraws_media(
    local_bridge, tmp_path
):
    from client_api.gateway import RemoteGateway
    from tests.backend.client_api.test_gateway import create_role
    from tests.backend.client_api.test_uploads import image_bytes

    await create_role(local_bridge)
    workspace = local_bridge.runtime.session_manager.workspace
    gateway = RemoteGateway(local_bridge, workspace)
    controller = RemoteAccessController(local_bridge, workspace, gateway=gateway)
    await controller.handle(
        "remote.configure",
        {"enabled": True, "public_origin": ORIGIN, "port": unused_port()},
    )
    try:
        async with httpx.AsyncClient(
            base_url=controller.status()["local_url"], headers=HEADERS, trust_env=False
        ) as client:
            assert (
                await client.post(
                    "/api/uploads?role_id=mira",
                    content=image_bytes(),
                    headers={"Content-Type": "image/png"},
                )
            ).status_code == 401
            token, paired, _ = await pair(controller, client)
            headers = {"Cookie": f"{COOKIE_NAME}={token}", "Content-Type": "image/png"}
            response = await client.post(
                "/api/uploads?role_id=mira&name=photo.png",
                content=image_bytes(),
                headers=headers,
            )
            assert response.status_code == 201
            uploaded = response.json()
            assert uploaded["resource"]["kind"] == "image"
            assert (
                await client.get(uploaded["resource"]["url"], headers=headers)
            ).content == image_bytes()
            other, _, _ = await pair(controller, client)
            assert (
                await client.delete(
                    f'/api/uploads/{uploaded["attachment_id"]}',
                    headers={"Cookie": f"{COOKIE_NAME}={other}"},
                )
            ).status_code == 400
            await controller.handle(
                "remote.devices.revoke", {"device_id": paired.json()["device"]["id"]}
            )
            assert (
                await client.get(uploaded["resource"]["url"], headers=headers)
            ).status_code == 401
    finally:
        await controller.aclose()


async def test_binary_frames_disconnect_only_the_remote_client(tmp_path):
    async with running(tmp_path) as (controller, client, _, service):
        token, _, _ = await pair(controller, client)
        async with remote_socket(controller, token) as connection:
            await connection.send(b"not JSON")
            with pytest.raises(ConnectionClosed):
                await connection.recv()
        assert not service.listeners
        assert (
            await client.get(
                "/api/session", headers={"Cookie": f"{COOKIE_NAME}={token}"}
            )
        ).status_code == 200


async def test_connection_check_requires_active_instance_challenge(tmp_path):
    async with running(tmp_path) as (controller, client, _, _):
        assert (await client.get("/api/check/not-a-local-challenge")).status_code == 401
        controller._check = (
            "test-active-challenge",
            datetime.now(UTC) + timedelta(seconds=15),
        )
        assert (await client.get("/api/check/非法挑战")).status_code == 401
        response = await client.get("/api/check/test-active-challenge")
        assert response.status_code == 200
        assert response.json() == {
            "instance_id": controller.status()["instance_id"],
            "nonce": "test-active-challenge",
            "protocol": 1,
        }
        controller._check = (
            "test-active-challenge",
            datetime.now(UTC) - timedelta(seconds=1),
        )
        assert (await client.get("/api/check/test-active-challenge")).status_code == 401


async def test_revoke_releases_preview_pins_but_allows_accepted_card_commit(
    local_bridge, monkeypatch
):
    from client_api.caller import ClientCaller
    from tests.backend.client_api.test_uploads import chunks

    controller = RemoteAccessController(local_bridge, local_bridge.role_store.workspace)
    await controller.handle(
        "remote.configure",
        {"enabled": True, "public_origin": ORIGIN, "port": unused_port()},
    )
    try:
        ticket = controller.create_pairing()["pairing_url"].split("#")[1]
        device, credential = await controller.pair(ticket, "phone")
        caller = ClientCaller.paired_owner(
            device["id"], lambda: controller.authenticate(credential)
        )
        scope = "device:" + device["id"]
        files = local_bridge.files
        card = await files.receive(
            chunks(b'{"name":"Card","description":"persona"}'),
            scope=scope,
            role_id="",
            purpose="role_card",
            name="card.json",
            content_type="",
            authorize=caller.recheck,
        )

        async def invoke(method, payload):
            return await controller.gateway.invoke(
                {"id": "card", "method": method, "payload": payload}, caller=caller
            )

        idle = await invoke(
            "roles.cardImport.preview", {"attachment_id": card.attachment_id}
        )
        active_card = await files.receive(
            chunks(b'{"name":"Active","description":"persona"}'),
            scope=scope,
            role_id="",
            purpose="role_card",
            name="active.json",
            content_type="",
            authorize=caller.recheck,
        )
        active = await invoke(
            "roles.cardImport.preview", {"attachment_id": active_card.attachment_id}
        )
        assert idle["error"] is None and active["error"] is None
        service = local_bridge.service._current.service
        original = service.role_service.create_role_async
        entered, release = asyncio.Event(), asyncio.Event()

        async def pending(**kwargs):
            entered.set()
            await release.wait()
            return await original(**kwargs)

        monkeypatch.setattr(service.role_service, "create_role_async", pending)
        accepted = asyncio.create_task(
            invoke(
                "roles.cardImport.commit",
                {
                    "import_id": active["payload"]["import_id"],
                    "role_id": "accepted-card",
                },
            )
        )
        await asyncio.wait_for(entered.wait(), 2)
        controller.revoke(device["id"])
        assert card.attachment_id not in files.uploads._inflight
        assert files.uploads._inflight[active_card.attachment_id] == 1
        assert (
            idle["payload"]["import_id"]
            not in service.role_card_import_service._imports
        )
        release.set()
        with pytest.raises(AccessDenied):
            await accepted
        assert local_bridge.role_store.get_role("accepted-card") is not None
        assert (
            not files.uploads._inflight
            and not service.role_card_import_service._imports
        )
    finally:
        await controller.aclose()
