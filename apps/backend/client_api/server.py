"""Authenticated loopback transport; public device access belongs to phase A2."""

from __future__ import annotations

import asyncio
import json
import logging
import secrets
import sys
from http import HTTPStatus
from typing import Any, TextIO

from websockets.asyncio.server import Server, ServerConnection, serve
from websockets.exceptions import ConnectionClosed
from websockets.http11 import Request, Response

from desktop_bridge.server import DesktopBridgeServer
from .caller import ClientCaller
from .frames import ClientEventTooLarge, encode_frame
from .observation import ClientObservation
from .native_channel import NativeConnection

PROTOCOL_VERSION = 1
transport_logger = logging.getLogger("shiori.client_api.transport")
# websockets DEBUG frame dumps would include the private authentication frame.
transport_logger.setLevel(logging.INFO)


class LocalClientServer:
    """Serve multiple trusted local clients with one ephemeral process credential."""

    def __init__(self, bridge: DesktopBridgeServer) -> None:
        self.bridge = bridge
        self._token = secrets.token_urlsafe(32)
        self._server: Server | None = None

    async def start(self) -> dict[str, Any]:
        """Bind only loopback and return credentials for the private owner pipe."""
        if self._server is not None:
            raise RuntimeError("local client server already started")
        self._server = await serve(
            self._connect,
            "127.0.0.1",
            0,
            origins=[None],
            process_request=self._check_path,
            max_size=64 * 1024 * 1024,
            close_timeout=1,
            logger=transport_logger,
        )
        port = next(iter(self._server.sockets)).getsockname()[1]
        endpoint = {
            "url": f"ws://127.0.0.1:{port}/bridge",
            "token": self._token,
            "protocol": PROTOCOL_VERSION,
        }
        native = self.bridge.native_parent.bootstrap()
        if native is not None:
            endpoint["native"] = native
        return endpoint

    @staticmethod
    def _check_path(connection: ServerConnection, request: Request) -> Response | None:
        if request.path != "/bridge":
            return connection.respond(HTTPStatus.NOT_FOUND, "Not found\n")
        return None

    async def _connect(self, connection: ServerConnection) -> None:
        native_connection: NativeConnection | None = None
        try:
            async with asyncio.timeout(5):
                raw = await connection.recv()
            authentication = json.loads(raw)
            token = (
                authentication.get("token")
                if isinstance(authentication, dict)
                else None
            )
            if (
                not isinstance(authentication, dict)
                or authentication.get("type") != "auth"
                or not isinstance(token, str)
                or not secrets.compare_digest(token.encode(), self._token.encode())
            ):
                await connection.close(1008, "Authentication required")
                return
            observation = ClientObservation()
            native_ready = {}
            if "native" in authentication:

                async def send_native(payload: dict[str, Any]) -> None:
                    await connection.send(json.dumps(payload, ensure_ascii=False))

                async def close_native() -> None:
                    await connection.close(1001, "Native connection replaced")

                native_connection = await self.bridge.native_parent.register(
                    authentication["native"],
                    connection_id=observation.connection_id,
                    send=send_native,
                    close=close_native,
                )
                native_ready = {
                    "native": self.bridge.native_parent.ready(native_connection)
                }
            await connection.send(
                json.dumps(
                    {
                        "type": "ready",
                        "protocol": PROTOCOL_VERSION,
                        **observation.ready(),
                        **native_ready,
                    }
                )
            )

            async def read_line() -> str | None:
                while True:
                    try:
                        frame = await connection.recv()
                    except ConnectionClosed:
                        return None
                    if not isinstance(frame, str):
                        await connection.close(1003, "JSON text required")
                        return None
                    try:
                        value = json.loads(frame)
                    except (ValueError, RecursionError):
                        # Ordinary malformed JSON retains its original business
                        # error behavior; it cannot authenticate a native frame.
                        return frame
                    if isinstance(value, dict) and str(
                        value.get("type", "")
                    ).startswith("native."):
                        try:
                            await self.bridge.native_parent.receive(
                                native_connection, value
                            )
                        except (ValueError, TypeError, RecursionError):
                            await connection.close(1008, "Invalid native frame")
                            return None
                        continue
                    return frame

            async def write_payload(payload: dict[str, Any]) -> None:
                try:
                    await connection.send(encode_frame(payload))
                except ClientEventTooLarge:
                    await connection.close(
                        1009, "Business event too large; resync required"
                    )
                    raise
                except ConnectionClosed as exc:
                    raise ConnectionError("local client disconnected") from exc

            await self.bridge.serve_streams(
                read_line=read_line,
                write_payload=write_payload,
                caller=ClientCaller.local_owner(observation.connection_id),
                observation=observation,
            )
        except ClientEventTooLarge:
            return
        except (TimeoutError, ValueError, UnicodeDecodeError):
            await connection.close(1008, "Authentication required")
        except ConnectionClosed:
            return
        finally:
            self.bridge.native_parent.disconnect(native_connection)
            await connection.close()

    async def aclose(self) -> None:
        """Stop accepting clients and release all local sockets."""
        if self._server is not None:
            self._server.close()
            await self._server.wait_closed()


async def serve_local_clients(bridge: DesktopBridgeServer, output: TextIO) -> None:
    """Publish startup once; only EOF on the private owner pipe stops the process."""
    for stream in (sys.stdin, output, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="strict")
    server = LocalClientServer(bridge)
    try:
        endpoint = await server.start()
        ready = {
            "id": "bridge-listening",
            "type": "event",
            "method": "bridge.listening",
            "payload": endpoint,
        }
        _ = output.write(json.dumps(ready) + "\n")
        output.flush()
        while await asyncio.to_thread(sys.stdin.readline):
            pass
    finally:
        await server.aclose()
