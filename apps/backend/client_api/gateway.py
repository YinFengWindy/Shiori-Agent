"""The paired owner's bounded business surface over the existing desktop Agent."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from desktop_bridge.server import DesktopBridgeServer
from shiori_sdk.bridge import BridgeError, BridgeResponse

from .admission import PreparedPayload
from .caller import ClientCaller
from .media import RemoteMedia
from .projection import RemoteProjection, fields
from .uploads import RemoteUploads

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


class RemoteGateway:
    """Validate public commands and project output before crossing the boundary."""

    def __init__(self, bridge: DesktopBridgeServer, workspace: Path) -> None:
        self.bridge = bridge
        self.media = RemoteMedia(workspace)
        self.uploads = RemoteUploads(workspace)
        self._projection = RemoteProjection(self.media)

    async def invoke(
        self, request: dict[str, Any], *, caller: ClientCaller
    ) -> dict[str, Any]:
        """Use shared owner admission; this adapter only prepares remote resources."""
        if caller.authority != "paired_owner" or not caller.device_id:
            raise ValueError("公网调用必须具有已认证设备身份")
        response = await self.bridge.invoke(
            request,
            caller=caller,
            prepare_payload=lambda method, payload: self._prepare_uploads(
                method, payload, caller
            ),
        )
        payload = request.get("payload")
        return self._response(
            response.id,
            response.method,
            payload if isinstance(payload, dict) else {},
            response,
        )

    def _prepare_uploads(
        self, method: str, payload: dict[str, Any], caller: ClientCaller
    ) -> PreparedPayload:
        """Keep upload ownership and pinning separate from business validation."""
        device_id = caller.device_id
        assert device_id is not None
        upload_ids = payload.get("media", []) if method == "chat.send" else []
        role_id = payload.get("role_id", "").strip()
        pinned: list[str] = []
        execution_payload = dict(payload)

        def release() -> None:
            for item in pinned:
                self.uploads.release(item)

        try:
            paths = []
            for item in upload_ids:
                path = self.uploads.resolve(item, device_id=device_id, role_id=role_id)
                self.uploads.pin(item, device_id=device_id, role_id=role_id)
                pinned.append(item)
                paths.append(str(path))
            if upload_ids:
                execution_payload["media"] = paths
        except BaseException:
            release()
            raise

        def accepted() -> None:
            for item in pinned:
                self.uploads.retain(item, device_id=device_id, role_id=role_id)

        return PreparedPayload(execution_payload, accepted, release)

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
                    response.payload, str(payload["role_id"]).strip()
                )
        return BridgeResponse(
            id=request_id,
            type="response",
            method=method,
            payload=projected,
            error=(
                BridgeError(
                    response.error.code,
                    response.error.message,
                    (
                        {"request_outcome": "rejected"}
                        if response.error.details.get("request_outcome") == "rejected"
                        else {}
                    ),
                )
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
