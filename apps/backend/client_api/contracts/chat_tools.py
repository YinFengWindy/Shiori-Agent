"""Safe chat search, navigation, media and context control projections."""

from typing import Literal
from pydantic import RootModel
from .base import ClientDTO
from .models import ClientMessage, ClientMediaItem, ClientSessionSummary


class ClientSearchHit(ClientDTO):
    """A real persisted hit in a current role's main chat projection."""

    id: str
    role_id: str
    session_key: str
    seq: int
    role: str
    preview: str
    timestamp: str


class ClientSearchResult(ClientDTO):
    """Visibility is applied before counting and paging ranked results."""

    results: list[ClientSearchHit]
    total_count: int
    query: str
    limit: int
    offset: int
    has_more: bool


class ClientMessagesAround(ClientDTO):
    """Chronological visible neighbours of a real, visible target."""

    messages: list[ClientMessage]
    target_message_id: str
    session_key: str
    has_more_before: bool
    has_more_after: bool
    oldest_seq: int | None
    newest_seq: int | None
    total_count: int
    context: int


class ClientAroundResult(ClientDTO):
    """Summary, target, neighbours and revision from one database snapshot."""

    role_id: str
    epoch: str
    revision: int
    session: ClientSessionSummary
    around: ClientMessagesAround


class ClientImageHistoryMessage(ClientDTO):
    """Media slots retain original indices, including unavailable resources."""

    message_id: str
    seq: int
    timestamp: str | None
    media_items: list[ClientMediaItem]


class ClientImageHistoryResult(ClientDTO):
    """Complete media-only index, independent of the loaded chat window."""

    role_id: str
    session_key: str
    epoch: str
    revision: int
    media_items: list[ClientImageHistoryMessage]


class ClientInputEstimate(ClientDTO):
    """Actual measured input and its estimate source."""

    tokens: int
    source: str


class ClientContextBudget(ClientDTO):
    """Explicit safe capacity and reservation values from the actual request."""

    estimate: ClientInputEstimate
    model_context_window: int
    output_reservation_tokens: int
    safety_margin_tokens: int
    input_limit_tokens: int
    trigger_tokens: int
    target_tokens: int
    schema_tokens: int
    model_auto_compact_token_limit: int | None
    trigger_ratio: float
    target_ratio: float


class ClientCompactionResult(ClientDTO):
    """Staged persisted outcomes; memory success does not imply window success."""

    committed: bool
    phase: str
    can_compact: bool
    memory_required: bool
    memory_committed: bool
    failure_stage: str
    error: str = ""
    detail: str = ""
    reduction: str = ""
    reason: str
    configured_retained_turns: int
    retained_turns: int
    retained_start: int
    snapshot_stop: int
    before_tokens: int | None
    before_source: str | None
    after_source: str | None
    after_tokens: int | None
    budget: ClientContextBudget | None
    window_version: int
    memory_version: int
    memory_cursor: int
    model: str
    attempts: int
    compaction_count: int
    retained_reduction_reason: str
    memory_start: int | None
    memory_stop: int | None
    memory_status: str
    window_start: int
    published_version: int
    relationship_version: int
    degraded: bool
    degradation_attempts: int
    removed_categories: list[str]
    tools_disabled: bool
    failure_kind: str
    final_budget: ClientContextBudget | None
    generation: int


class ClientContextState(ClientDTO):
    """Actual user context; unavailable measurements and versions remain null.

    model_identity is public registration/model/effort identity, never provider
    connection identity. Context continuity includes legitimately bound private
    history and is intentionally broader than main-chat display visibility.
    """

    session_key: str
    context_key: str
    model: str
    model_identity: str
    tokens: int | None
    source: str | None
    model_context_window: int | None
    input_limit_tokens: int | None
    budget: ClientContextBudget | None = None
    configured_retained_turns: int | None = None
    window_start: int | None = None
    window_version: int | None = None
    compaction_count: int | None = None
    memory_cursor: int | None = None
    memory_version: int | None = None
    published_version: int | None = None
    relationship_version: int | None = None
    memory_status: str | None = None
    last_compaction: ClientCompactionResult | None = None
    last_request: ClientCompactionResult | None = None
    can_compact: bool
    busy: bool
    reason: str
    result: ClientCompactionResult | None


class ClientUserContextUpdated(ClientDTO):
    """Actual user-context busy transition; never an external context result."""

    scope: Literal["user"]
    role_id: str
    session_key: str
    context_key: Literal["user"]
    busy: bool


class ClientRoleContextUpdated(ClientDTO):
    """Role gate or external context changed; reread the user context."""

    scope: Literal["role"]
    role_id: str
    session_key: str
    context_key: None
    busy: None


class ClientAllContextsUpdated(ClientDTO):
    """Identity or tool availability changed; invalidate current context reads."""

    scope: Literal["all"]
    role_id: None
    session_key: None
    context_key: None
    busy: None


class ClientContextUpdated(
    RootModel[
        ClientUserContextUpdated | ClientRoleContextUpdated | ClientAllContextsUpdated
    ]
):
    """Context control events are dispatched before the chat-turn reducer."""
