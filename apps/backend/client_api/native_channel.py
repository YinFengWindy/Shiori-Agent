"""One authenticated Windows parent channel, outside ordinary business dispatch."""

from __future__ import annotations

import asyncio
import hashlib
import json
import secrets
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any
from uuid import uuid4

from pydantic import TypeAdapter

from .contracts.instance import ClientHostSummary, ClientHostUpdateSnapshot
from .contracts.native import (
    NATIVE_COMMAND_LIMIT,
    NATIVE_PENDING_LIMIT,
    NATIVE_QUEUE_LIMIT,
    NativeAuthentication,
    NativeBootstrap,
    NativeCheckReply,
    NativeActionReply,
    NativeIdentity,
    NativeOperationReply,
    NativeReady,
    NativeRequest,
    NativeState,
    NativeStatusReply,
    parse_native_frame,
)

SendFrame = Callable[[dict[str, Any]], Awaitable[None]]
CloseConnection = Callable[[], Awaitable[None]]


class NativeChannelUnavailable(RuntimeError):
    """A command may have crossed the socket; callers must never infer rejection."""

    def __init__(self, *, sent: bool = False) -> None:
        super().__init__("Windows 应用当前不可用")
        self.sent = sent


class NativeChannelBusy(RuntimeError):
    """The finite native queue rejected admission before writing any frame."""


@dataclass
class NativeConnection:
    """A server-created lease; an obsolete socket cannot replace or close its successor."""

    identity: NativeIdentity
    authentication: NativeAuthentication
    send: SendFrame
    close: CloseConnection
    pending: dict[str, tuple[Any, asyncio.Future]] = field(default_factory=dict)
    snapshot: ClientHostUpdateSnapshot | None = None


class NativeParentChannel:
    """Keep parent attribution and pending work stable across runtime generations."""

    def __init__(
        self,
        expected_host_epoch: str | None,
        publish_event: SendFrame,
    ) -> None:
        self._expected_host_epoch = expected_host_epoch
        self._capability = secrets.token_urlsafe(32)
        # The application epoch is a random main-owned identifier, not a path or
        # credential. Stable derivation permits recovery after a Python restart.
        self._host_ref = hashlib.sha256(
            f"shiori-native-host\0{expected_host_epoch}".encode()
        ).hexdigest()
        self._publish_event = publish_event
        self._connection: NativeConnection | None = None
        self._registration_seq = 0
        self._slots = asyncio.Semaphore(NATIVE_PENDING_LIMIT)
        self._waiting = 0
        self._closed = False

    def bootstrap(self) -> dict | None:
        """Expose the separate capability only through the private parent pipe."""
        if not self._expected_host_epoch:
            return None
        return NativeBootstrap(
            protocol=1,
            capability=self._capability,
            expected_host_epoch=self._expected_host_epoch,
        ).model_dump()

    async def register(
        self,
        value: object,
        *,
        connection_id: str,
        send: SendFrame,
        close: CloseConnection,
    ) -> NativeConnection:
        """Validate independent authority before replacing the previous live lease."""
        from desktop_bridge.operation_context import PROCESS_EPOCH

        auth = NativeAuthentication.model_validate(value)
        if (
            self._closed
            or self._expected_host_epoch is None
            or auth.host_epoch != self._expected_host_epoch
            or not secrets.compare_digest(auth.capability, self._capability)
            or auth.registration_seq <= self._registration_seq
        ):
            raise ValueError("Native authentication required")
        previous = self._connection
        current = NativeConnection(
            identity=NativeIdentity(
                protocol=1,
                backend_epoch=PROCESS_EPOCH,
                connection_id=connection_id,
                lease_id=uuid4().hex,
                host_ref=self._host_ref,
                host_epoch=auth.host_epoch,
            ),
            authentication=auth,
            send=send,
            close=close,
        )
        self._connection = current
        self._registration_seq = auth.registration_seq
        if previous is not None:
            self._settle(previous)
            await previous.close()
        return current

    def ready(self, connection: NativeConnection) -> dict:
        """Ready fields stay private even though the socket also carries business RPC."""
        return NativeReady(
            protocol=1,
            host_ref=connection.identity.host_ref,
            host_epoch=connection.identity.host_epoch,
            lease_id=connection.identity.lease_id,
            registration_seq=connection.authentication.registration_seq,
        ).model_dump()

    def summary(self) -> ClientHostSummary | None:
        """Only an authenticated live owner advertises its actual native capabilities."""
        current = self._connection
        if current is None:
            return None
        descriptor = current.authentication.descriptor
        return ClientHostSummary(
            host_ref=current.identity.host_ref,
            host_epoch=current.identity.host_epoch,
            platform=descriptor.platform,
            version=descriptor.version,
            capabilities=descriptor.capabilities,
            available=True,
        )

    def require_target(self, host_ref: str, host_epoch: str) -> NativeConnection:
        """No best-effort fallback to another parent or application lifetime."""
        current = self._connection
        if (
            current is None
            or current.identity.host_ref != host_ref
            or current.identity.host_epoch != host_epoch
        ):
            raise NativeChannelUnavailable()
        return current

    def require_connection(self, connection_id: str) -> NativeConnection:
        """Private resource borrowing requires the actual registered main connection."""
        current = self._connection
        if current is None or current.identity.connection_id != connection_id:
            raise ValueError("仅已认证 Windows 主进程可使用此操作")
        return current

    async def receive(self, connection: NativeConnection | None, value: object) -> None:
        """Consume fixed native frames before logging, business admission or events."""
        if connection is None or connection is not self._connection:
            raise ValueError("Native lease required")
        frame = parse_native_frame(value)
        identity = connection.identity.model_dump()
        if any(getattr(frame, key) != expected for key, expected in identity.items()):
            raise ValueError("Native identity mismatch")
        if isinstance(frame, NativeState):
            await self._update_snapshot(connection, frame.snapshot)
            return
        pending = connection.pending.get(frame.request_id)
        if pending is None:
            raise ValueError("Native reply has no pending request")
        request, future = pending
        if frame.action != request.action:
            raise ValueError("Native action mismatch")
        for key in ("caller_scope", "operation_id", "fingerprint"):
            expected = getattr(request, key, None)
            if request.action == "operation.read" and key != "fingerprint":
                expected = getattr(request.params, key)
            if getattr(frame, key, None) != expected:
                raise ValueError("Native operation mismatch")
        if isinstance(frame, (NativeStatusReply, NativeCheckReply)):
            await self._update_snapshot(connection, frame.result)
        if isinstance(frame, (NativeActionReply, NativeOperationReply)):
            if frame.result.operation_id != frame.operation_id:
                raise ValueError("Native result identity mismatch")
        if not future.done():
            future.set_result(frame)

    async def _update_snapshot(
        self, connection: NativeConnection, snapshot: ClientHostUpdateSnapshot
    ) -> None:
        if snapshot.host_epoch != connection.identity.host_epoch:
            raise ValueError("Native snapshot identity mismatch")
        previous = connection.snapshot
        if previous is not None and snapshot.revision <= previous.revision:
            return
        connection.snapshot = snapshot
        await self._publish_event(
            {
                "id": uuid4().hex,
                "type": "event",
                "method": "instance.host.updated",
                "payload": {
                    "host_ref": connection.identity.host_ref,
                    "host_epoch": connection.identity.host_epoch,
                    "revision": snapshot.revision,
                },
            }
        )

    async def request(
        self,
        connection: NativeConnection,
        action: str,
        params: dict,
        *,
        caller_scope: str | None = None,
        operation_id: str | None = None,
        fingerprint: str | None = None,
        before_send: Callable[[], None] | None = None,
    ):
        """Use only the formal action union, with bounded queued and pending frames."""
        if connection is not self._connection or self._closed:
            raise NativeChannelUnavailable()
        if self._waiting >= NATIVE_QUEUE_LIMIT:
            raise NativeChannelBusy("Windows 应用请求繁忙")
        self._waiting += 1
        entered = False
        try:
            async with self._slots:
                entered = True
                self._waiting -= 1
                return await self._send(
                    connection,
                    action,
                    params,
                    caller_scope=caller_scope,
                    operation_id=operation_id,
                    fingerprint=fingerprint,
                    before_send=before_send,
                )
        finally:
            # A cancelled queue waiter never reached the semaphore body.
            if not entered:
                self._waiting -= 1

    async def _send(self, connection, action, params, *, before_send=None, **operation):
        if connection is not self._connection or self._closed:
            raise NativeChannelUnavailable()
        payload = {
            **connection.identity.model_dump(),
            "type": "native.request",
            "request_id": uuid4().hex,
            "action": action,
            "params": params,
            **{key: value for key, value in operation.items() if value is not None},
        }
        request = TypeAdapter(NativeRequest).validate_python(payload)
        if len(json.dumps(payload, ensure_ascii=False).encode()) > NATIVE_COMMAND_LIMIT:
            raise ValueError("Native command too large")
        future = asyncio.get_running_loop().create_future()
        connection.pending[request.request_id] = (request, future)
        try:
            if before_send is not None:
                before_send()
            try:
                await connection.send(payload)
            except Exception:
                raise NativeChannelUnavailable(sent=True) from None
            return await future
        finally:
            connection.pending.pop(request.request_id, None)

    def disconnect(self, connection: NativeConnection | None) -> None:
        """Settle only this socket's requests, preserving a newer registration."""
        if connection is None:
            return
        self._settle(connection)
        if connection is self._connection:
            self._connection = None

    @staticmethod
    def _settle(connection: NativeConnection) -> None:
        for _request, future in connection.pending.values():
            if not future.done():
                future.set_exception(NativeChannelUnavailable(sent=True))

    async def aclose(self) -> None:
        """Withdraw parent admission and settle pending work during process shutdown."""
        self._closed = True
        current = self._connection
        self.disconnect(current)
        if current is not None:
            await current.close()
