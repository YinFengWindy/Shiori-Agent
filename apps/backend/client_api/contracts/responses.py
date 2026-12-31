"""Typed business results, including honest legacy and recovery variants."""

from .domains import DOMAIN_RESPONSE_MODELS
from .notifications import NotificationSnapshot, NotificationPage, NotificationReadState
from .phone import PHONE_RESPONSE_MODELS
from .memory import MEMORY_RESPONSE_MODELS
from .management import INSTANCE_RESPONSE_MODELS
from typing import Any, Literal

from pydantic import RootModel

from .roles import ROLE_RESPONSE_MODELS
from .settings import SETTINGS_RESPONSE_MODELS
from .chat_tools import (
    ClientAroundResult,
    ClientSearchResult,
    ClientImageHistoryResult,
    ClientContextState,
)

from .resources import (
    ClientFilePolicy,
    ClientPreparedAttachmentsResult,
    DiscardAttachmentsResult,
    ClientResourcesResult,
)

from .models import (
    ClientDTO,
    ClientMessage,
    ClientMessagePage,
    ClientRole,
    ClientSessionSummary,
)


class ClientRolesResult(ClientDTO):
    """Full role list consumed by owner clients and existing SDK host consumers."""

    roles: list[ClientRole]


class ClientSessionResult(ClientDTO):
    """Opening and paging share the same session and message page types."""

    session: ClientSessionSummary
    page: ClientMessagePage


class ClientActiveTurn(ClientDTO):
    """Authoritative live turn identity read during recovery."""

    turn_id: str
    status: Literal["running", "cancelling"]


class ClientSessionState(ClientSessionResult):
    """The domain snapshot before a connection attaches its observation range."""

    revision: int
    epoch: str
    active_turn: ClientActiveTurn | None


class ClientSessionSnapshot(ClientSessionState):
    """A snapshot with the business-event watermarks observed around its read."""

    connection_id: str
    watermark: int
    observed_watermark: int


class ClientOperationMissing(ClientDTO):
    """No receipt exists in this authenticated caller's scope."""

    found: Literal[False]
    operation_id: str


class ClientOperationFound(ClientDTO):
    """A durable receipt, whose deleted message may legitimately be absent."""

    found: Literal[True]
    operation_id: str
    status: Literal[
        "accepted", "running", "completed", "failed", "cancelled", "interrupted"
    ]
    turn_id: str
    session: ClientSessionSummary
    message: ClientMessage | None
    events: list[dict[str, Any]] = []


class ClientOperationResult(RootModel[ClientOperationFound | ClientOperationMissing]):
    """Receipt presence is explicit and never inferred from missing fields."""


class ClientLegacySendResult(ClientDTO):
    """Existing SDK sends without operation IDs still return their real user row."""

    session: ClientSessionSummary
    message: ClientMessage
    turn_id: str
    events: list[dict[str, Any]]


class ClientCompactResult(ClientDTO):
    """Legacy /compact produces context control state, never a chat acceptance."""

    context: ClientContextState


class ClientSendResult(
    RootModel[ClientOperationFound | ClientLegacySendResult | ClientCompactResult]
):
    """A real receipt, legacy send or context result without fabricated status."""


class ClientRetryResult(ClientLegacySendResult):
    """A new turn referencing the existing failed user's persisted message."""


class ClientCancelResult(ClientDTO):
    """Cancellation outcome and any persisted partial assistant message."""

    status: Literal["idle", "mismatch", "interrupted"]
    session_key: str
    turn_id: str
    message: str
    session: ClientSessionSummary | None = None
    message_payload: ClientMessage | None = None


RESPONSE_MODELS = {
    **INSTANCE_RESPONSE_MODELS,
    **DOMAIN_RESPONSE_MODELS,
    **PHONE_RESPONSE_MODELS,
    **MEMORY_RESPONSE_MODELS,
    **ROLE_RESPONSE_MODELS,
    **SETTINGS_RESPONSE_MODELS,
    "files.policy": ClientFilePolicy,
    "files.describe": ClientPreparedAttachmentsResult,
    "files.discard": DiscardAttachmentsResult,
    "resources.describe": ClientResourcesResult,
    "roles.list": ClientRolesResult,
    "session.openByRole": ClientSessionResult,
    "notifications.sync": NotificationSnapshot,
    "notifications.page": NotificationPage,
    "notifications.read": NotificationReadState,
    "session.sync": ClientSessionSnapshot,
    "session.messagesPage": ClientSessionResult,
    "session.search": ClientSearchResult,
    "session.messagesAround": ClientAroundResult,
    "session.imageHistory": ClientImageHistoryResult,
    "chat.context.status": ClientContextState,
    "chat.context.compact": ClientContextState,
    "chat.send": ClientSendResult,
    "chat.operation": ClientOperationResult,
    "chat.cancel": ClientCancelResult,
    "chat.retry": ClientRetryResult,
}
