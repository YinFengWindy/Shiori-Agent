"""The paired owner's bounded business surface over the existing desktop Agent."""

from __future__ import annotations

import asyncio
import hashlib
import json
from collections.abc import Callable
from pathlib import Path
from typing import Any
from uuid import uuid4

from desktop_bridge.server import DesktopBridgeServer
from shiori_sdk.bridge import BridgeError, BridgeResponse

from .media import RemoteMedia
from .projection import RemoteProjection, fields
from .uploads import RemoteUploads

_INPUTS = {
    "roles.list": frozenset(),
    "session.openByRole": frozenset({"role_id"}),
    "session.sync": frozenset({"role_id"}),
    "chat.operation": frozenset({"role_id", "operation_id"}),
    "session.messagesPage": frozenset({"role_id", "before_seq", "limit"}),
    "chat.send": frozenset(
        {
            "role_id",
            "content",
            "turn_id",
            "client_message_id",
            "operation_id",
            "media",
            "reply_to_message_id",
            "reply_to_content",
            "reply_to_sender",
        }
    ),
    "chat.cancel": frozenset({"role_id", "turn_id"}),
}
_CHAT_EVENTS = {
    "chat.delta": ("session_key", "turn_id", "content_delta", "thinking_delta"),
    "chat.done": (
        "session_key",
        "turn_id",
        "role_id",
        "reply",
        "thinking",
        "total_tokens",
        "thinking_duration_ms",
    ),
    "chat.error": ("session_key", "turn_id", "message"),
    "chat.cancelled": ("session_key", "turn_id"),
    "chat.tool.started": (
        "session_key",
        "turn_id",
        "iteration",
        "call_id",
        "tool_name",
    ),
    "chat.tool.completed": (
        "session_key",
        "turn_id",
        "iteration",
        "call_id",
        "tool_name",
        "status",
        "result_preview",
    ),
}


def _text(
    payload: dict[str, Any], key: str, *, limit: int, required: bool = False
) -> str:
    value = payload.get(key, "")
    if (
        not isinstance(value, str)
        or len(value) > limit
        or (required and not value.strip())
    ):
        raise ValueError(f"{key} 无效")
    return value


class RemoteGateway:
    """Validate public commands and project output before crossing the boundary."""

    def __init__(self, bridge: DesktopBridgeServer, workspace: Path) -> None:
        self.bridge = bridge
        self.media = RemoteMedia(workspace)
        self.uploads = RemoteUploads(workspace)
        self._projection = RemoteProjection(self.media)

    def _request(self, request: dict[str, Any]) -> tuple[str, str, dict[str, Any]]:
        if not isinstance(request, dict) or set(request) - {"id", "method", "payload"}:
            raise ValueError("请求字段无效")
        request_id = _text(request, "id", limit=128, required=True)
        method = _text(request, "method", limit=64, required=True)
        allowed = _INPUTS.get(method)
        if allowed is None:
            raise ValueError("此操作不向手机开放")
        payload = request.get("payload", {})
        if not isinstance(payload, dict) or set(payload) - allowed:
            raise ValueError("请求参数无效")
        if method == "roles.list":
            return request_id, method, {}
        role_id = _text(payload, "role_id", limit=128, required=True).strip()
        if self.bridge.role_store.get_role(role_id) is None:
            raise ValueError("角色不存在")
        result: dict[str, Any] = {"role_id": role_id}
        if method == "session.messagesPage":
            for key, default, maximum in (
                ("limit", 50, 100),
                ("before_seq", None, 2**63 - 1),
            ):
                value = payload.get(key, default)
                if value is not None:
                    if type(value) is not int or not 1 <= value <= maximum:
                        raise ValueError(f"{key} 无效")
                    result[key] = value
        elif method == "chat.send":
            media = payload.get("media", [])
            if (
                not isinstance(media, list)
                or len(media) > 8
                or any(not isinstance(item, str) or len(item) != 32 for item in media)
            ):
                raise ValueError("附件引用无效")
            result["media"] = media
            result["content"] = _text(payload, "content", limit=32768)
            if not result["content"].strip() and not media:
                raise ValueError("消息不能为空")
            for key, limit in (
                ("turn_id", 128),
                ("client_message_id", 128),
                ("operation_id", 128),
                ("reply_to_message_id", 128),
                ("reply_to_content", 8192),
                ("reply_to_sender", 256),
            ):
                if key in payload:
                    result[key] = _text(payload, key, limit=limit, required=True)
        elif method == "chat.cancel":
            result["session_key"] = f"role:{role_id}"
            result["turn_id"] = _text(payload, "turn_id", limit=128, required=True)
        elif method == "chat.operation":
            result["operation_id"] = _text(
                payload, "operation_id", limit=128, required=True
            )
        return request_id, method, result

    async def invoke(
        self,
        request: dict[str, Any],
        *,
        authorize: Callable[[], None],
        device_id: str = "",
    ) -> dict[str, Any]:
        """Execute only admitted business commands; recheck auth after queueing."""
        authorize()
        try:
            request_id, method, payload = self._request(request)
            fingerprint = None
            caller_scope = f"device:{device_id}" if device_id else "local"
            if method == "chat.send" and payload.get("operation_id"):
                fingerprint = hashlib.sha256(
                    json.dumps(
                        {
                            key: payload.get(key)
                            for key in (
                                "role_id",
                                "content",
                                "media",
                                "reply_to_message_id",
                                "reply_to_content",
                                "reply_to_sender",
                            )
                        },
                        ensure_ascii=False,
                        sort_keys=True,
                        separators=(",", ":"),
                    ).encode()
                ).hexdigest()
                previous = await self.bridge.invoke(
                    {
                        "id": f"remote:{uuid4().hex}",
                        "method": "chat.operation",
                        "payload": {
                            "role_id": payload["role_id"],
                            "operation_id": payload["operation_id"],
                        },
                    },
                    caller_scope=caller_scope,
                    operation_fingerprint=fingerprint,
                    before_execute=authorize,
                )
                authorize()
                if previous.error is not None or previous.payload.get("found"):
                    return self._response(request_id, method, payload, previous)
            upload_ids = payload.get("media", []) if method == "chat.send" else []
            if upload_ids:
                payload["media"] = [
                    str(
                        self.uploads.resolve(
                            item, device_id=device_id, role_id=payload["role_id"]
                        )
                    )
                    for item in upload_ids
                ]
        except (ValueError, FileNotFoundError) as exc:
            return BridgeResponse(
                id=(
                    str(request.get("id", ""))[:128]
                    if isinstance(request, dict)
                    else ""
                ),
                type="response",
                method="invalid_request",
                error=BridgeError("invalid_request", str(exc)),
            ).to_dict()

        def before_execute() -> None:
            authorize()
            for item in upload_ids:
                self.uploads.resolve(
                    item, device_id=device_id, role_id=payload["role_id"]
                )

        async def execute():
            try:
                response = await self.bridge.invoke(
                    {
                        "id": f"remote:{uuid4().hex}",
                        "method": method,
                        "payload": payload,
                    },
                    before_execute=before_execute,
                    caller_scope=caller_scope,
                    operation_fingerprint=fingerprint,
                )
                if response.error is None:
                    for item in upload_ids:
                        self.uploads.retain(
                            item, device_id=device_id, role_id=payload["role_id"]
                        )
                return response
            finally:
                for item in upload_ids:
                    self.uploads.release(item)

        for item in upload_ids:
            self.uploads.pin(item, device_id=device_id, role_id=payload["role_id"])
        if upload_ids:
            operation = asyncio.create_task(execute())
            operation.add_done_callback(
                lambda done: None if done.cancelled() else done.exception()
            )
            response = await asyncio.shield(operation)
        else:
            response = await execute()
        authorize()
        return self._response(request_id, method, payload, response)

    def _response(
        self,
        request_id: str,
        method: str,
        payload: dict[str, Any],
        response: BridgeResponse,
    ) -> dict[str, Any]:
        """Apply the same safe projection to original results and durable receipts."""
        projected: dict[str, Any] = {}
        if response.error is None:
            if method == "roles.list":
                projected["roles"] = [
                    self._projection.role(role)
                    for role in response.payload.get("roles", [])
                    if isinstance(role, dict)
                ]
            else:
                projected = self._projection.payload(
                    response.payload, str(payload["role_id"])
                )
        return BridgeResponse(
            id=request_id,
            type="response",
            method=method,
            payload=projected,
            error=(
                BridgeError(response.error.code, response.error.message)
                if response.error
                else None
            ),
        ).to_dict()

    def project_event(self, event: dict[str, Any]) -> dict[str, Any] | None:
        """Only main-chat business events cross the network, never plugin IPC."""
        if event.get("type") != "event":
            return None
        method = event.get("method")
        payload = event.get("payload")
        if not isinstance(method, str) or not isinstance(payload, dict):
            return None
        if method == "roles.updated":
            projected = fields(payload, ("role_id",))
        elif method in _CHAT_EVENTS or method in {"session.updated", "chat.message"}:
            session = payload.get("session")
            key = payload.get("session_key") or (
                session.get("key") if isinstance(session, dict) else None
            )
            if not isinstance(key, str) or not key.startswith("role:"):
                return None
            role_id = key.removeprefix("role:")
            if self.bridge.role_store.get_role(role_id) is None:
                return None
            projected = (
                fields(payload, _CHAT_EVENTS[method])
                if method in _CHAT_EVENTS
                else self._projection.payload(payload, role_id)
            )
            # An update containing only a channel message must not manufacture a
            # visible main-chat update (or grant that message's media).
            if (
                "messages" in payload
                and payload["messages"]
                and not projected.get("messages")
            ):
                return None
        else:
            return None
        return {
            "id": str(event.get("id", "")),
            "type": "event",
            "method": method,
            "payload": projected,
        }
