"""The paired owner's bounded business surface over the existing desktop Agent."""

from __future__ import annotations

from typing import Any

from desktop_bridge.server import DesktopBridgeServer
from shiori_sdk.bridge import BridgeError, BridgeResponse

from .caller import ClientCaller
from .contracts.events import EVENT_MODELS
from .contracts.protocol import response_model
from .media_projection import project_remote_media


class RemoteGateway:
    """Validate public commands and project output before crossing the boundary."""

    def __init__(self, bridge: DesktopBridgeServer) -> None:
        self.bridge = bridge
        self.files = bridge.files

    async def invoke(
        self, request: dict[str, Any], *, caller: ClientCaller
    ) -> dict[str, Any]:
        """Use shared owner admission; this adapter only prepares remote resources."""
        if caller.authority != "paired_owner" or not caller.device_id:
            raise ValueError("公网调用必须具有已认证设备身份")
        response = await self.bridge.invoke(
            request,
            caller=caller,
        )
        return self._response(response)

    @staticmethod
    def _response(response: BridgeResponse) -> dict[str, Any]:
        """Only media locations differ from the business owner's formal result."""
        projected: dict[str, Any] = {}
        if response.error is None:
            projected = project_remote_media(
                response_model(response.method, response.payload)
            ).model_dump(exclude_unset=True)
        return BridgeResponse(
            id=response.id,
            type="response",
            method=response.method,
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
        projected = project_remote_media(model.model_validate(payload)).model_dump(
            exclude_unset=True
        )
        return {
            "id": str(event.get("id", "")),
            "type": "event",
            "method": method,
            "payload": projected,
        }
