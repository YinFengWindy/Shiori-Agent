from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from typing import Any

WritePayload = Callable[[dict[str, Any]], Awaitable[None]]


class BridgeStreamWriter:
    """Isolates a connection's bounded output queue from shared business tasks."""

    def __init__(self, write_payload: WritePayload, *, queue_size: int = 128) -> None:
        self._write_payload = write_payload
        self._queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(queue_size)
        self._closed = False
        self._task = asyncio.create_task(self._run(), name="desktop-bridge-writer")

    def send(self, payload: dict[str, Any]) -> bool:
        """Accept a frame immediately, or tell the owner to detach a failed reader."""
        if self._closed or self._task.done():
            return False
        try:
            self._queue.put_nowait(payload)
        except asyncio.QueueFull:
            return False
        return True

    async def wait_closed(self) -> None:
        """Let the connection observe output failure independently of its reader."""
        await asyncio.shield(self._task)

    async def aclose(self) -> None:
        """Discard undeliverable frames and release this connection's writer."""
        self._closed = True
        _ = self._task.cancel()
        _ = await asyncio.gather(self._task, return_exceptions=True)
        while not self._queue.empty():
            _ = self._queue.get_nowait()

    async def _run(self) -> None:
        while True:
            await self._write_payload(await self._queue.get())
