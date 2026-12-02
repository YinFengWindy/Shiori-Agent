"""Actual HTTP byte delivery rechecks authorization after each read."""

from types import SimpleNamespace
import httpx
import pytest
from client_api.access import AccessDenied, COOKIE_NAME
from client_api.gateway import RemoteGateway
from client_api.remote_server import create_remote_app
from tests.backend.client_api.test_gateway import create_role


async def test_http_upload_and_resource_download_use_same_owned_file_then_stop_on_revocation(
    local_bridge,
):
    await create_role(local_bridge)
    service = local_bridge.service._current.service
    gateway = RemoteGateway(local_bridge, service.workspace)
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
