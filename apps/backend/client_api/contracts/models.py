"""Host-owned role and conversation DTOs shared by every owner client."""

from typing import Any

from pydantic import Field
from .base import ClientDTO
from .resources import ClientResource, ClientRoleResource


class ClientRoleCharacter(ClientDTO):
    """Editable character definition retained in the complete role view."""

    profile: str
    personality: str
    behavior_rules: str
    response_constraints: str
    nickname: str


class ClientImportProvenance(ClientDTO):
    """Card attribution recorded by the existing import owner."""

    format: str
    card_version: str | None
    creator: str
    tags: list[str]
    source: list[str]
    created_at: str | int | float | None
    updated_at: str | int | float | None
    imported_at: str


class ClientRoleProfile(ClientDTO):
    """Versioned role profile, including optional card provenance."""

    version: int
    character: ClientRoleCharacter
    import_provenance: ClientImportProvenance | None = None


class ClientRoleAssetCategory(ClientDTO):
    """One role-owned asset category and its send permission."""

    id: str
    name: str
    allow_role_send: bool


class ClientLastMessage(ClientDTO):
    """Bounded chat-list preview produced from the newest persisted message."""

    role: str
    content: str
    timestamp: str
    has_media: bool


class ClientRole(ClientDTO):
    """Complete existing host role fields, without whole-object serialization."""

    id: str
    name: str
    description: str
    system_prompt: str
    background: str
    profile: ClientRoleProfile
    runtime_config: dict[str, Any]
    memory_init_state: dict[str, Any]
    avatar: str | None
    avatar_abs: str | None
    chat_background: str | None
    chat_background_abs: str | None
    illustrations: list[str]
    illustrations_abs: list[str]
    asset_categories: list[ClientRoleAssetCategory]
    asset_category_bindings: dict[str, str]
    plugin_state: dict[str, dict[str, Any]]
    avatar_resource: ClientResource | None = None
    chat_background_resource: ClientResource | None = None
    illustration_resources: list[ClientRoleResource] = Field(default_factory=list)
    last_message: ClientLastMessage | None = None
    created_at: str
    updated_at: str


class ClientTurnMetrics(ClientDTO):
    """The two persisted usage metrics displayed by the chat view."""

    total_tokens: int = Field(default=0, ge=0)
    thinking_duration_ms: int = Field(default=0, ge=0)


class ClientMessageMetadata(ClientDTO):
    """Only business identity, quote and presentation metadata cross the API."""

    turn_id: str = ""
    client_message_id: str = ""
    operation_id: str = ""
    trigger_user_message_id: str = ""
    reply_to_message_id: str = ""
    reply_to_content: str = ""
    reply_to_sender: str = ""
    streamed_reply: bool = False
    interrupted_reply: bool = False
    proactive: bool = False
    turn_metrics: ClientTurnMetrics = Field(default_factory=ClientTurnMetrics)


class ClientToolCall(ClientDTO):
    """A complete persisted or streaming tool-call presentation record."""

    call_id: str
    name: str
    status: str
    arguments: dict[str, Any]
    final_arguments: dict[str, Any]
    result: str


class ClientToolCallGroup(ClientDTO):
    """One model iteration's text, thinking and tool calls."""

    text: str
    reasoning_content: str
    calls: list[ClientToolCall]


class ClientMediaItem(ClientResource):
    """One resource in its original persisted message position."""

    index: int


class ClientMessage(ClientDTO):
    """Business message fields; absent persisted identities are never fabricated."""

    # Defaults make legacy, not-yet-persisted rows representable. Producers use
    # exclude_unset so absent IDs/cursors are omitted rather than synthesized.
    id: str = ""
    seq: int = 0
    session_key: str = ""
    is_target: bool = False
    role: str
    content: str
    timestamp: str = ""
    reasoning_content: str | None = None
    tool_chain: list[ClientToolCallGroup] = Field(default_factory=list)
    media: list[str] = Field(default_factory=list)
    media_items: list[ClientMediaItem] = Field(default_factory=list)
    metadata: ClientMessageMetadata = Field(default_factory=ClientMessageMetadata)


class ClientSessionMetadata(ClientDTO):
    """Formal role display state; private maintenance and plugin data stay owned."""

    role_id: str = ""
    current_mood: str = ""
    current_mood_updated_at: str = ""
    current_thought: str = ""
    active_illustration: str | None = None


class ClientSessionSummary(ClientDTO):
    """A persisted session identity and explicit display state without history."""

    key: str
    created_at: str
    updated_at: str
    last_consolidated: int
    metadata: ClientSessionMetadata
    revision: int


class ClientMessagePage(ClientDTO):
    """One bounded database page with independent history and revision cursors."""

    messages: list[ClientMessage]
    limit: int
    has_more: bool
    oldest_seq: int | None
    newest_seq: int | None
    session_oldest_seq: int | None
    session_newest_seq: int | None
    total_count: int
    before_seq: int | None
    next_before_seq: int | None
    revision: int
