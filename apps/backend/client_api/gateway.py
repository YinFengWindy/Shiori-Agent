"""The paired owner's bounded business surface over the existing desktop Agent."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from desktop_bridge.server import DesktopBridgeServer
from shiori_sdk.bridge import BridgeError, BridgeResponse

from .admission import PreparedPayload
from .caller import ClientCaller
from .contracts.events import EVENT_MODELS
from .contracts.protocol import response_model
from .media import RemoteMedia
from .media_projection import RemoteMediaProjection
from .uploads import RemoteUploads


class RemoteGateway:
    """Validate public commands and project output before crossing the boundary."""

    def __init__(self, bridge: DesktopBridgeServer, workspace: Path) -> None:
        self.bridge = bridge
        self.media = RemoteMedia(workspace)
        self.uploads = RemoteUploads(workspace)
        self._projection = RemoteMediaProjection(self.media)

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
        return self._response(
            response.id,
            response.method,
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
        response: BridgeResponse,
    ) -> dict[str, Any]:
        """Only media locations differ from the business owner's formal result."""
        projected: dict[str, Any] = {}
        if response.error is None:
            projected = self._projection.project(
                response_model(method, response.payload)
            ).model_dump(exclude_unset=True)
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
        model = EVENT_MODELS.get(method)
        if model is None:
            return None
        projected = self._projection.project(model.model_validate(payload)).model_dump(
            exclude_unset=True
        )
        return {
            "id": str(event.get("id", "")),
            "type": "event",
            "method": method,
            "payload": projected,
        }
