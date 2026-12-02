"""Connection-local observation of the shared business event catalog."""

from typing import Any
from uuid import uuid4

from desktop_bridge.operation_context import PROCESS_EPOCH

from .contracts.events import EVENT_MODELS
from .contracts.requests import CLIENT_API_VERSION


class ClientObservation:
    """Only public business events advance this connection's sequence cursor."""

    def __init__(self, connection_id: str | None = None) -> None:
        self.connection_id = connection_id or uuid4().hex
        self.watermark = 0

    def ready(self) -> dict[str, Any]:
        """The same business-version and identity fields on both transports."""
        return {
            "client_api_version": CLIENT_API_VERSION,
            "connection_id": self.connection_id,
            "epoch": PROCESS_EPOCH,
            "watermark": self.watermark,
        }

    def event(self, event: dict[str, Any]) -> dict[str, Any]:
        """Decorate catalog events; private IPC remains local and unsequenced."""
        if event.get("type") != "event" or event.get("method") not in EVENT_MODELS:
            return event
        self.watermark += 1
        return {
            **event,
            "connection_id": self.connection_id,
            "epoch": PROCESS_EPOCH,
            "watermark": self.watermark,
        }

    def snapshot(self, payload: dict[str, Any], before: int) -> dict[str, Any]:
        """Attach the observed event range without conflating it with DB revision."""
        return {
            **payload,
            "epoch": PROCESS_EPOCH,
            "connection_id": self.connection_id,
            "watermark": before,
            "observed_watermark": self.watermark,
        }
