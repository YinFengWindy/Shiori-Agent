"""Server-created caller identity; request JSON never grants authority."""

from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class ClientCaller:
    """Authenticated origin and the live authorization check for queued work."""

    authority: Literal["local_owner", "paired_owner", "internal"]
    receipt_scope: str
    recheck: Callable[[], None]
    device_id: str | None = None
    connection_id: str | None = None

    @classmethod
    def local_owner(cls) -> "ClientCaller":
        """Only the authenticated private transport constructs local owners."""
        return cls("local_owner", "local", lambda: None)

    @classmethod
    def internal(
        cls, receipt_scope: str = "local", recheck: Callable[[], None] | None = None
    ) -> "ClientCaller":
        """Preserve server-side integrations without treating them as wire clients."""
        return cls("internal", receipt_scope, recheck or (lambda: None))

    @classmethod
    def paired_owner(
        cls,
        device_id: str,
        recheck: Callable[[], None],
        connection_id: str | None = None,
    ) -> "ClientCaller":
        """Keep durable receipt ownership tied to a verified device grant."""
        if not device_id or not device_id.strip():
            raise ValueError("设备身份不能为空")
        return cls(
            "paired_owner", f"device:{device_id}", recheck, device_id, connection_id
        )
