"""Business events shared by every connection; plugin IPC is not in this map."""

from .domains import DOMAIN_EVENT_MODELS
from .notifications import NotificationReadState
from .phone import PHONE_EVENT_MODELS
from .management import INSTANCE_EVENT_MODELS
from typing import Any
from pydantic import Field

from .models import ClientDTO, ClientMessage, ClientSessionSummary
from .settings import ClientSettingsApplied
from .chat_tools import ClientContextUpdated


class ClientRolesUpdated(ClientDTO):
    """A role catalog change; an omitted identity invalidates the entire list."""

    role_id: str = ""


class ClientSessionUpdated(ClientDTO):
    """Explicit main-conversation delta produced by the session presenter."""

    session: ClientSessionSummary
    message: ClientMessage | None
    messages: list[ClientMessage]
    session_key: str
    role_id: str
    change: str
    turn_id: str = ""


class ClientChatMessage(ClientSessionUpdated):
    """A committed intermediate assistant message belonging to the active turn."""

    turn_id: str = Field(...)


class ClientTurnEvent(ClientDTO):
    """The exact role conversation and turn addressed by a live chat event."""

    session_key: str
    turn_id: str


class ClientChatDelta(ClientTurnEvent):
    """Incremental visible text and thinking, never an implied persisted row."""

    content_delta: str
    thinking_delta: str


class ClientChatDone(ClientTurnEvent):
    """A committed model turn's complete text and display metrics."""

    role_id: str
    reply: str
    thinking: str | None
    tools_used: list[str]
    total_tokens: int | None
    thinking_duration_ms: int | None


class ClientChatError(ClientTurnEvent):
    """A failed turn with the existing scrubbed diagnostic detail."""

    message: str
    detail: str = ""


class ClientToolStarted(ClientTurnEvent):
    """The actual tool input shown while a tool is running."""

    iteration: int
    call_id: str
    tool_name: str
    arguments: dict[str, Any]


class ClientToolCompleted(ClientToolStarted):
    """Tool completion preserves final arguments and the producer's result."""

    final_arguments: dict[str, Any]
    status: str
    result_preview: str


SESSION_EVENT_MODELS = {
    "session.updated": ClientSessionUpdated,
    "chat.message": ClientChatMessage,
    "chat.delta": ClientChatDelta,
    "chat.done": ClientChatDone,
    "chat.error": ClientChatError,
    "chat.cancelled": ClientTurnEvent,
    "chat.tool.started": ClientToolStarted,
    "chat.tool.completed": ClientToolCompleted,
}

EVENT_MODELS = {
    **INSTANCE_EVENT_MODELS,
    "notifications.changed": NotificationReadState,
    "memory.provider.updated": ClientDTO,
    **DOMAIN_EVENT_MODELS,
    **PHONE_EVENT_MODELS,
    "chat.context.updated": ClientContextUpdated,
    "runtime.applied": ClientSettingsApplied,
    "roles.updated": ClientRolesUpdated,
    **SESSION_EVENT_MODELS,
}
