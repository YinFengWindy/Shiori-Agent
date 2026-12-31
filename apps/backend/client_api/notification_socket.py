"""A narrow WSS reader for the native companion; never a second chat socket."""

import asyncio
import json
from typing import Any

from starlette.websockets import WebSocket

from .access import AccessDenied, RemoteAccessController, SOCKET_LEASE_SECONDS
from .caller import ClientCaller
from .frames import encode_frame

NOTIFICATION_METHODS = {"notifications.sync", "notifications.page"}
INVALIDATIONS = {
    "session.updated",
    "chat.message",
    "roles.updated",
    "notifications.changed",
    "runtime.applied",
}


def _unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("重复字段")
    return result


def _command(raw: object) -> dict[str, Any] | None:
    if not isinstance(raw, str) or len(raw.encode()) > 64 * 1024:
        return None
    try:
        frame = json.loads(raw, object_pairs_hook=_unique)
    except (ValueError, RecursionError):
        return None
    if frame == {"type": "ping"}:
        return frame
    if (
        not isinstance(frame, dict)
        or set(frame) != {"id", "type", "method", "payload"}
        or frame["type"] != "request"
        or not isinstance(frame["method"], str)
        or frame["method"] not in NOTIFICATION_METHODS
        or not isinstance(frame["id"], str)
        or not 0 < len(frame["id"].strip()) <= 128
        or not isinstance(frame["payload"], dict)
    ):
        return None
    del frame["type"]
    return frame


class NotificationSocket:
    """Serialize reads per grant and coalesce wakeups without queuing private events."""

    def __init__(
        self,
        controller: RemoteAccessController,
        connection: WebSocket,
        caller: ClientCaller,
        *,
        write_timeout: float,
        idle_timeout: float,
    ) -> None:
        self.controller = controller
        self.connection = connection
        self.caller = caller
        self.write_timeout = write_timeout
        self.idle_timeout = idle_timeout
        self._write = asyncio.Lock()
        self._changed = asyncio.Event()
        self._observing = False

    async def _signal(self, event: dict) -> None:
        if event.get("method") in INVALIDATIONS:
            self._changed.set()

    async def _send(self, frame: dict) -> None:
        async with asyncio.timeout(self.write_timeout), self._write:
            self.caller.recheck()
            await self.connection.send_text(encode_frame(frame))

    async def changes(self) -> None:
        """A hint reveals no message, resource, role or read payload."""
        while True:
            await self._changed.wait()
            self._changed.clear()
            await self._send({"type": "changed"})

    async def serve(self) -> None:
        """Only the foreground client may create read receipts, even on a paired phone."""
        assert self.caller.connection_id is not None
        service = self.controller.bridge.service
        try:
            await self._send(
                {
                    "type": "ready",
                    "protocol": 1,
                    "instance_id": self.controller.status()["instance_id"],
                    "device_id": self.caller.device_id,
                }
            )
            while True:
                async with asyncio.timeout(self.idle_timeout):
                    frame = await self.connection.receive()
                request = _command(frame.get("text"))
                if request is None:
                    return
                self.caller.recheck()
                self.controller.touch(self.caller.connection_id)
                if request.get("type") == "ping":
                    await self._send({"type": "pong"})
                    continue
                # Subscribe before the first snapshot, not on idle legacy health sockets.
                if not self._observing:
                    service.add_event_listener(self._signal, plugin_events=False)
                    self._observing = True
                try:
                    async with asyncio.timeout(min(30, SOCKET_LEASE_SECONDS)):
                        reply = await self.controller.gateway.invoke(
                            request, caller=self.caller
                        )
                except (AccessDenied, TimeoutError):
                    raise
                except (ValueError, KeyError):
                    return
                await self._send(reply)
        finally:
            if self._observing:
                service.remove_event_listener(self._signal)
