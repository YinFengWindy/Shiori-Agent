"""A bounded public HTTP/WSS adapter reached only through the configured proxy."""

from __future__ import annotations

import asyncio
import contextlib
import ipaddress
import json
import logging
import mimetypes
import os
import socket
from collections.abc import Iterator
from urllib.parse import urlsplit

import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, Response, StreamingResponse
from starlette.routing import Route, WebSocketRoute
from starlette.websockets import WebSocket, WebSocketDisconnect

from client_api.access import AccessDenied, COOKIE_MAX_AGE, COOKIE_NAME
from client_api.caller import ClientCaller, device_scope
from client_api.frames import ClientEventTooLarge, encode_frame
from client_api.observation import ClientObservation
from client_api.web_assets import ClientWebAssets
from desktop_bridge.operation_context import PROCESS_EPOCH

logger = logging.getLogger(__name__)
MAX_MESSAGE_BYTES = 64 * 1024
SECURITY_HEADERS = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
}


def _check_proxy(connection, origin: str, *, mutation: bool = False) -> None:
    """Check actual socket peer and exact authority without deriving authentication."""
    if connection.client is None:
        raise AccessDenied("代理来源无效")
    try:
        is_loopback = ipaddress.ip_address(connection.client.host).is_loopback
    except ValueError:
        is_loopback = False
    headers = connection.headers
    if (
        not is_loopback
        or not origin
        or headers.getlist("host") != [urlsplit(origin).netloc]
        or headers.getlist("x-forwarded-proto") != ["https"]
        or headers.getlist("forwarded")
        or headers.getlist("x-forwarded-host")
    ):
        raise AccessDenied("代理入口无效")
    origins = headers.getlist("origin")
    if (origins and origins != [origin]) or (mutation and origins != [origin]):
        raise AccessDenied("请求来源无效")
    # A duplicate cookie header is ambiguous to framework cookie parsers.
    if len(headers.getlist("cookie")) > 1:
        raise AccessDenied("设备凭据无效")


async def _json_body(request: Request) -> dict:
    if (
        request.headers.get("content-type", "").split(";")[0].strip()
        != "application/json"
    ):
        raise ValueError("请求必须是 JSON")
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > 8192:
            raise ValueError("请求过大")
    result = json.loads(body)
    if not isinstance(result, dict):
        raise ValueError("请求必须是对象")
    return result


def create_remote_app(controller, *, web_root=None) -> Starlette:
    """Build the public routes; none exposes the private bridge/control namespace."""
    assets = ClientWebAssets(web_root)

    async def http(request: Request) -> Response:
        try:
            _check_proxy(
                request,
                controller.origin,
                mutation=request.method not in {"GET", "HEAD"},
            )
            controller.require_enabled()
            path = request.url.path
            if path in {"/", "/pair"} or path.startswith("/assets/"):
                try:
                    file, media_type = assets.resolve(path)
                    result = FileResponse(file, media_type=media_type)
                except RuntimeError:
                    result = JSONResponse(
                        {"error": "手机页面尚未构建，请先构建共享客户端"},
                        status_code=503,
                    )
            elif path == "/api/pair":
                body = await _json_body(request)
                if set(body) != {"ticket", "name"}:
                    raise ValueError("配对参数无效")
                device, token = await controller.pair(body["ticket"], body["name"])
                result = JSONResponse({"device": device})
                result.set_cookie(
                    COOKIE_NAME,
                    token,
                    max_age=COOKIE_MAX_AGE,
                    httponly=True,
                    secure=True,
                    samesite="strict",
                    path="/",
                )
            elif path.startswith("/api/check/"):
                result = JSONResponse(
                    controller.check_challenge(request.path_params["nonce"])
                )
            else:
                device = controller.authenticate(request.cookies.get(COOKIE_NAME))
                if path == "/api/session":
                    result = JSONResponse(
                        {
                            "instance_id": controller.status()["instance_id"],
                            "device": controller.device_view(device),
                            "protocol": 1,
                        }
                    )
                elif path == "/api/uploads":
                    token = request.cookies.get(COOKIE_NAME)
                    purpose = request.query_params.get("purpose", "chat")
                    if purpose not in {
                        "chat",
                        "role_asset",
                        "role_card",
                        "plugin_package",
                    }:
                        raise ValueError("文件用途无效")
                    attachment = await controller.gateway.files.receive(
                        request.stream(),
                        scope=device_scope(device["id"]),
                        role_id=request.query_params.get("role_id", ""),
                        role_draft_id=request.query_params.get("role_draft_id"),
                        purpose=purpose,
                        name=request.query_params.get("name", ""),
                        content_type=request.headers.get("content-type", "")
                        .split(";")[0]
                        .strip(),
                        authorize=lambda: controller.authenticate(token),
                    )
                    result = JSONResponse(
                        controller.gateway._projection.project(attachment).model_dump(),
                        status_code=201,
                    )
                elif path.startswith("/api/uploads/"):
                    controller.gateway.uploads.discard(
                        request.path_params["upload_id"],
                        device_id=device_scope(device["id"]),
                    )
                    result = Response(status_code=204)
                elif path.startswith("/api/resources/"):
                    resource_ref = request.path_params["resource_id"]
                    scope = device_scope(device["id"])
                    resources = controller.gateway.files.resources
                    descriptor = resources.local(resource_ref, scope)
                    token = request.cookies.get(COOKIE_NAME)

                    async def read_resource():
                        controller.authenticate(token)
                        lease = resources.borrow(resource_ref, scope)
                        try:
                            current = lease.resource
                            with open(current.path, "rb") as stream:
                                opened = os.fstat(stream.fileno())
                                if (
                                    str(opened.st_dev),
                                    str(opened.st_ino),
                                    opened.st_size,
                                    f"{opened.st_mtime_ns}:{opened.st_size}",
                                ) != (
                                    current.device,
                                    current.inode,
                                    current.size_bytes,
                                    current.version,
                                ):
                                    raise FileNotFoundError("资源已变化")
                                while True:
                                    controller.authenticate(token)
                                    latest = lease.validate()
                                    now = os.fstat(stream.fileno())
                                    if (
                                        latest != current
                                        or now.st_size != opened.st_size
                                        or now.st_mtime_ns != opened.st_mtime_ns
                                        or os.path.realpath(current.path)
                                        != current.canonical_path
                                    ):
                                        raise FileNotFoundError("资源已变化")
                                    chunk = await asyncio.to_thread(
                                        stream.read, 64 * 1024
                                    )
                                    if not chunk:
                                        break
                                    controller.authenticate(token)
                                    yield chunk
                        finally:
                            lease.release()

                    from urllib.parse import quote

                    result = StreamingResponse(
                        read_resource(),
                        media_type=descriptor.mime_type,
                        headers={
                            "Content-Disposition": (
                                "inline"
                                if descriptor.mime_type.startswith(("image/", "audio/"))
                                else "attachment"
                            )
                            + "; filename*=UTF-8''"
                            + quote(descriptor.name)
                        },
                    )
                elif path.startswith("/api/media/"):
                    asset = controller.gateway.media.resolve(
                        request.path_params["asset_id"]
                    )
                    media_type = (
                        mimetypes.guess_type(str(asset))[0]
                        or "application/octet-stream"
                    )
                    token = request.cookies.get(COOKIE_NAME)

                    async def read_asset():
                        # Resolve again when streaming starts and authorize each
                        # chunk so revocation also withdraws media access.
                        try:
                            controller.authenticate(token)
                            current = controller.gateway.media.resolve(
                                request.path_params["asset_id"]
                            )
                            with current.open("rb") as source:
                                while chunk := await asyncio.to_thread(
                                    source.read, 64 * 1024
                                ):
                                    controller.authenticate(token)
                                    yield chunk
                        except AccessDenied:
                            return

                    result = StreamingResponse(read_asset(), media_type=media_type)
                else:
                    result = Response(status_code=404)
        except AccessDenied:
            result = JSONResponse(
                {"error": "未授权，请在电脑端重新配对"}, status_code=401
            )
        except (ValueError, KeyError, UnicodeError, TimeoutError):
            result = JSONResponse(
                {"error": "请求参数无效或配对已过期"}, status_code=400
            )
        except (FileNotFoundError, PermissionError):
            result = JSONResponse({"error": "媒体不可用"}, status_code=404)
        except OSError:
            logger.exception("remote access storage request failed")
            result = JSONResponse({"error": "本机存储不可用"}, status_code=503)
        result.headers.update(SECURITY_HEADERS)
        return result

    async def websocket(connection: WebSocket) -> None:
        try:
            _check_proxy(connection, controller.origin, mutation=True)
            token = connection.cookies.get(COOKIE_NAME)
            device = controller.authenticate(token)
            connection_id, stopped = controller.attach(device["id"])
        except AccessDenied:
            await connection.close(code=1008)
            return
        try:
            await connection.accept(
                headers=[
                    (key.lower().encode(), value.encode())
                    for key, value in SECURITY_HEADERS.items()
                ]
            )
        except BaseException:
            controller.detach(connection_id)
            raise
        outgoing: asyncio.Queue[str] = asyncio.Queue(maxsize=32)
        pending: set[asyncio.Task] = set()
        observation = ClientObservation(connection_id)
        close_code = 1008

        def enqueue(payload: dict) -> None:
            nonlocal close_code
            if stopped.is_set():
                return
            try:
                controller.authenticate(token)
                serialized = encode_frame(payload)
                outgoing.put_nowait(serialized)
            except ClientEventTooLarge:
                close_code = 1009
                stopped.set()
            except (AccessDenied, asyncio.QueueFull):
                stopped.set()

        async def publish(event: dict) -> None:
            # Never await a network writer while the shared business publisher runs.
            if not stopped.is_set():
                projected = controller.gateway.project_event(event)
                if projected is not None:
                    enqueue(observation.event(projected))

        async def invoke(request: dict) -> None:
            try:
                before = observation.watermark
                response = await controller.gateway.invoke(
                    request,
                    caller=ClientCaller.paired_owner(
                        device["id"],
                        lambda: controller.authenticate(token),
                        connection_id,
                    ),
                )
                if request.get("method") == "session.sync" and not response.get(
                    "error"
                ):
                    response["payload"] = observation.snapshot(
                        response["payload"], before
                    )
                enqueue(response)
            except AccessDenied:
                stopped.set()
            except ValueError:
                enqueue(
                    {
                        "id": request.get("id", "remote-request"),
                        "type": "response",
                        "method": request.get("method", "invalid_request"),
                        "payload": {},
                        "error": {"code": "invalid_request", "message": "请求参数无效"},
                    }
                )
            except Exception:
                logger.exception("remote request failed")
                enqueue(
                    {
                        "id": request.get("id", "remote-request"),
                        "type": "response",
                        "method": request.get("method", "invalid_request"),
                        "payload": {},
                        "error": {
                            "code": "internal_error",
                            "message": "本地服务处理失败",
                        },
                    }
                )

        async def read() -> None:
            while True:
                async with asyncio.timeout(90):
                    message = await connection.receive()
                if message["type"] == "websocket.disconnect":
                    return
                raw = message.get("text")
                controller.authenticate(token)
                controller.touch(connection_id)
                if (
                    not isinstance(raw, str)
                    or len(raw.encode()) > MAX_MESSAGE_BYTES
                    or len(pending) >= 8
                ):
                    stopped.set()
                    return
                try:
                    request = json.loads(raw)
                    if not isinstance(request, dict):
                        raise ValueError("request must be an object")
                    if request == {"type": "ping"}:
                        enqueue(
                            {
                                "type": "pong",
                                "epoch": PROCESS_EPOCH,
                                "watermark": observation.watermark,
                                "connection_id": connection_id,
                            }
                        )
                        continue
                except (ValueError, UnicodeError):
                    enqueue(
                        {
                            "id": "remote-request",
                            "type": "response",
                            "method": "invalid_request",
                            "payload": {},
                            "error": {
                                "code": "invalid_request",
                                "message": "请求必须是 JSON 对象",
                            },
                        }
                    )
                    continue
                task = asyncio.create_task(invoke(request))
                pending.add(task)
                task.add_done_callback(pending.discard)

        async def write() -> None:
            while True:
                raw = await outgoing.get()
                controller.authenticate(token)
                async with asyncio.timeout(10):
                    await connection.send_text(raw)

        controller.bridge.service.add_event_listener(publish, plugin_events=False)
        enqueue(
            {
                "type": "ready",
                "protocol": 1,
                "instance_id": controller.status()["instance_id"],
                "device": controller.device_view(device),
                **observation.ready(),
                "heartbeat_interval_ms": 25000,
            }
        )
        tasks = [
            asyncio.create_task(read()),
            asyncio.create_task(write()),
            asyncio.create_task(stopped.wait()),
        ]
        try:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
        except (WebSocketDisconnect, AccessDenied, ConnectionError, TimeoutError):
            pass
        finally:
            stopped.set()
            controller.bridge.service.remove_event_listener(publish)
            controller.detach(connection_id)
            for task in (*tasks, *pending):
                task.cancel()
            await asyncio.gather(*tasks, *pending, return_exceptions=True)
            with contextlib.suppress(WebSocketDisconnect, RuntimeError, OSError):
                await connection.close(
                    code=close_code,
                    reason=(
                        "Business event too large; resync required"
                        if close_code == 1009
                        else ""
                    ),
                )

    return Starlette(
        routes=[
            Route("/", http),
            Route("/pair", http),
            Route("/assets/{asset:path}", http),
            Route("/api/pair", http, methods=["POST"]),
            Route("/api/session", http),
            Route("/api/check/{nonce}", http),
            Route("/api/media/{asset_id}", http),
            Route("/api/resources/{resource_id}", http),
            Route("/api/uploads", http, methods=["POST"]),
            Route("/api/uploads/{upload_id}", http, methods=["DELETE"]),
            WebSocketRoute("/api/ws", websocket),
        ]
    )


class _EmbeddedServer(uvicorn.Server):
    @contextlib.contextmanager
    def capture_signals(self) -> Iterator[None]:
        # main.py owns process shutdown; the optional listener must not replace it.
        yield


class RemoteServer:
    """Run the public adapter on a stable IPv4 loopback port in the owning loop."""

    def __init__(self, controller) -> None:
        self.app = create_remote_app(controller)
        self._server: _EmbeddedServer | None = None
        self._task: asyncio.Task | None = None
        self._socket: socket.socket | None = None

    @property
    def running(self) -> bool:
        """Report ASGI task liveness, not merely a retained controller."""
        return self._task is not None and not self._task.done()

    async def start(self, port: int) -> None:
        """Bind before launching ASGI so port errors remain ordinary local failures."""
        listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._socket = listener
        if os.name == "nt":
            # Windows REUSEADDR can steal another listener's port.
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        else:
            # POSIX may retain closed connections in TIME_WAIT after shutdown.
            listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind(("127.0.0.1", port))
        listener.listen(128)
        listener.setblocking(False)
        config = uvicorn.Config(
            self.app,
            host="127.0.0.1",
            port=port,
            proxy_headers=False,
            access_log=False,
            log_config=None,
            log_level="warning",
            lifespan="off",
            http="h11",
            loop="asyncio",
            ws="websockets-sansio",
            ws_max_size=MAX_MESSAGE_BYTES,
            ws_max_queue=8,
            limit_concurrency=64,
            timeout_keep_alive=5,
            timeout_graceful_shutdown=2,
        )
        self._server = _EmbeddedServer(config)
        self._task = asyncio.create_task(
            self._server.serve(sockets=[listener]), name="shiori-remote-server"
        )
        async with asyncio.timeout(5):
            while not self._server.started:
                if self._task.done():
                    self._task.result()
                    raise RuntimeError("remote server exited before startup")
                await asyncio.sleep(0.01)

    async def aclose(self) -> None:
        """Stop accepting remote clients without stopping the bridge or its work."""
        if self._server is not None:
            self._server.should_exit = True
        if self._task is not None:
            try:
                async with asyncio.timeout(5):
                    await asyncio.shield(self._task)
            except TimeoutError:
                self._task.cancel()
                await asyncio.gather(self._task, return_exceptions=True)
            self._task = None
        if self._socket is not None:
            self._socket.close()
            self._socket = None
