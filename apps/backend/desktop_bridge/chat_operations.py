"""Idempotent chat receipts and restart-safe status projection."""

from __future__ import annotations

import hashlib
import json
from typing import Any, TYPE_CHECKING

from .operation_context import PROCESS_EPOCH, caller_scope, operation_fingerprint
from session.store.recovery import ChatOperation

if TYPE_CHECKING:
    from .chat_requests import DesktopChatRequestHandler


def operation_for_send(payload: dict[str, Any], turn_id: str) -> ChatOperation | None:
    """Normalize an optional operation identity without trusting payload ownership."""
    operation_id = payload.get("operation_id")
    if operation_id is None:
        return None
    if (
        not isinstance(operation_id, str)
        or not operation_id.strip()
        or len(operation_id) > 128
    ):
        raise ValueError("operation_id 无效")
    supplied = operation_fingerprint.get()
    identity_payload = payload
    if caller_scope.get().startswith("device:"):
        # Existing public receipts were hashed after the old gateway supplied
        # these defaults. Keep that durable encoding at its single owner while
        # local/internal callers retain their original omitted-field encoding.
        identity_payload = {
            **payload,
            "role_id": str(payload.get("role_id") or "").strip(),
            "content": payload.get("content", ""),
            "media": payload.get("media", []),
        }
    fingerprint = (
        supplied
        or hashlib.sha256(
            json.dumps(
                {
                    key: identity_payload.get(key)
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
    )
    return ChatOperation(
        caller_scope.get(), operation_id, fingerprint, turn_id, PROCESS_EPOCH
    )


def read_operation(
    handler: DesktopChatRequestHandler,
    payload: dict[str, Any],
    *,
    fingerprint: str | None = None,
) -> dict[str, Any]:
    """Read a receipt in the authenticated scope, never replay its side effects."""
    operation_id = payload.get("operation_id")
    if (
        not isinstance(operation_id, str)
        or not operation_id.strip()
        or len(operation_id) > 128
    ):
        raise ValueError("operation_id 无效")
    role_id = str(payload.get("role_id") or "").strip()
    handler._role_service.repository.get_required(role_id)
    store = handler._app_service.session_manager._store
    receipt = store.chat_operation(caller_scope.get(), operation_id)
    if receipt is None:
        return {"found": False, "operation_id": operation_id}
    if receipt["session_key"] != f"role:{role_id}" or (
        fingerprint is not None and receipt["fingerprint"] != fingerprint
    ):
        raise ValueError("operation_id 已用于不同请求")
    status = receipt["status"]
    if status == "accepted":
        running = handler._chat_service.owns_chat_turn(
            receipt["session_key"], receipt["turn_id"]
        )
        if receipt["epoch"] != PROCESS_EPOCH:
            # The durable epoch already proves that this runner cannot still
            # own the operation. Querying it must not mutate the receipt.
            status = "interrupted"
        elif running:
            status = "running"
    message = store.get_message(receipt["message_id"])
    if message is not None and message.get("metadata", {}).get("_chat_operation") != {
        "scope": caller_scope.get(),
        "id": operation_id,
    }:
        # A reused role/sequence is a different message, never the old receipt.
        message = None
    return {
        "found": True,
        "operation_id": operation_id,
        "status": status,
        "turn_id": receipt["turn_id"],
        "session": handler._session_presenter.serialize_stored_summary(
            receipt["session_key"]
        ),
        "message": (
            handler._session_presenter.serialize_message(message) if message else None
        ),
    }
