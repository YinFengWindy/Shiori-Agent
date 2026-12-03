"""Explicit safe context projection at the owner-client boundary."""

import hashlib
import json
from typing import Any

from client_api.contracts.chat_tools import ClientContextState, ClientCompactionResult
from core.common.runtime_scope import current_runtime_lease
from .operation_context import PROCESS_EPOCH


def public_context_state(state: dict[str, Any]) -> dict[str, Any]:
    """Exclude private ownership, provider connection identity and raw diagnostics."""
    payload = {
        key: state[key] for key in ClientContextState.model_fields if key in state
    }
    selection = state.get("model_selection")
    payload["model_identity"] = ""
    if selection is not None:
        lease = current_runtime_lease()
        identity = [
            PROCESS_EPOCH,
            lease.generation if lease else 0,
            *(
                selection[key]
                for key in ("registration_id", "model", "effort", "role_id", "purpose")
            ),
        ]
        payload["model_identity"] = hashlib.sha256(
            json.dumps(identity, ensure_ascii=False, separators=(",", ":")).encode(
                "utf-8"
            )
        ).hexdigest()
    for key in ("result", "last_compaction", "last_request"):
        value = state.get(key)
        if value is not None:
            result = {
                field: value[field]
                for field in ClientCompactionResult.model_fields
                if field in value
            }
            if "removed_categories" in result:
                result["removed_categories"] = list(result["removed_categories"])
            # Only manual feedback has the existing classified public error and
            # redacted detail. Recorded last states deliberately omit raw errors.
            if key != "result":
                result.pop("error", None)
                result.pop("detail", None)
            payload[key] = result
    return ClientContextState.model_validate(payload).model_dump()


def all_contexts_invalidated() -> dict[str, Any]:
    """Refresh current context without exposing private identity/plugin data."""
    return {
        "scope": "all",
        "role_id": None,
        "session_key": None,
        "context_key": None,
        "busy": None,
    }
