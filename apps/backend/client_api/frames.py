"""Bound outbound memory without silently discarding valid business responses."""

import json
from typing import Any

from shiori_sdk.bridge import BridgeError, BridgeResponse

MAX_OUTBOUND_BYTES = 64 * 1024 * 1024


class ClientEventTooLarge(ValueError):
    """The connection must reconnect and recover after an undeliverable event."""


def encode_frame(payload: dict[str, Any]) -> str:
    """Preserve normal data; an oversized response remains a correlated failure."""
    serialized = json.dumps(payload, ensure_ascii=False)
    if len(serialized.encode()) <= MAX_OUTBOUND_BYTES:
        return serialized
    if payload.get("type") != "response":
        raise ClientEventTooLarge("Business event exceeds the transport size limit")
    return json.dumps(
        BridgeResponse(
            str(payload["id"]),
            "response",
            str(payload["method"]),
            error=BridgeError(
                "response_too_large", "响应超过传输大小限制，请缩小查询范围"
            ),
        ).to_dict(),
        ensure_ascii=False,
    )
