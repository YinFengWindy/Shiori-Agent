"""The same owner-checked resource positions for chat, role cards and notifications."""

from pathlib import Path

from client_api.contracts.resources import ClientResource
from client_api.resources import ClientResources
from .operation_context import caller_scope


def role_resource(
    resources: ClientResources, role_id: str, slot: str, key: str
) -> ClientResource:
    """Describe one role asset, retaining the original key only in its owner."""
    ref = resources.sign({"kind": "role", "role_id": role_id, "slot": slot, "key": key})
    return resources.describe(
        ref, caller_scope.get(), fallback_name=key.replace("\\", "/").rsplit("/", 1)[-1]
    )


def message_resource(
    resources: ClientResources, role_id: str, message_id: str, index: int, location: str
) -> ClientResource:
    """Describe one original message slot without adding presentation fields."""
    ref = resources.sign(
        {
            "kind": "message",
            "role_id": role_id,
            "message_id": message_id,
            "index": index,
        }
    )
    return resources.describe(
        ref, caller_scope.get(), fallback_name=Path(location).name
    )
