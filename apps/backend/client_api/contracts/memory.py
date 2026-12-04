"""Fixed host aliases for three guarded reads of the active memory provider."""

from typing import Annotated, Any, Literal
from pydantic import Field, field_validator
from pydantic.json_schema import SkipJsonSchema
from .base import ClientDTO
from .domains import DomainRoleRequest, Text


class MemoryReadRequest(DomainRoleRequest):
    """Bind a read to an actual provider activation, including hot replacements."""

    provider_revision: Text


class MemoryListRequest(MemoryReadRequest):
    """Only declared filter dimensions and occurrence-time ordering are admitted."""

    q: str = ""
    memory_type: str | SkipJsonSchema[None] = None
    memory_domain: str | SkipJsonSchema[None] = None
    status: str | SkipJsonSchema[None] = None
    sort_order: Literal["asc", "desc"] = "desc"
    page: Annotated[int, Field(ge=1)] = 1
    page_size: Annotated[int, Field(ge=1, le=100)] = 20

    @field_validator("memory_type", "memory_domain", "status", mode="before")
    @classmethod
    def no_null_filter(cls, value):
        """Omission preserves provider defaults; explicit null is invalid."""
        if value is None:
            raise ValueError("过滤器不能为 null")
        return value


class MemoryDetailRequest(MemoryReadRequest):
    """Select an item which the guarded provider must own for the role."""

    item_id: Text


class ClientMemoryProvider(ClientDTO):
    """Disabled, failed and unsupported providers are not empty successful reads."""

    plugin_id: str | None
    provider_revision: str | None
    status: Literal["ready", "disabled", "unsupported", "error"]
    error: str


class ClientMemoryDocument(ClientDTO):
    """A role document with safe failure text and no initialization on read."""

    name: Literal[
        "MEMORY.md", "SELF.md", "HISTORY.md", "PENDING.md", "RECENT_CONTEXT.md"
    ]
    status: Literal["missing", "error", "empty", "ready"]
    content: str
    error: str = ""


class ClientMemoryDocuments(ClientDTO):
    """The five existing memory documents and their provider activation."""

    role_id: str
    provider_revision: str
    documents: list[ClientMemoryDocument]


class ClientMemoryFilters(ClientDTO):
    """Only dimensions declared by the actual provider are available."""

    memory_type: list[str] | None = None
    memory_domain: list[str] | None = None
    status: list[str] | None = None


class ClientMemoryItem(ClientDTO):
    """Typed visible core plus separately bounded JSON-safe display metadata."""

    id: str
    summary: str
    memory_type: str | SkipJsonSchema[None] = None
    memory_domain: str | SkipJsonSchema[None] = None
    status: str | SkipJsonSchema[None] = None
    created_at: str | SkipJsonSchema[None] = None
    updated_at: str | SkipJsonSchema[None] = None
    happened_at: str | None = None
    source_ref: str | SkipJsonSchema[None] = None
    extra_json: dict[str, Any] = Field(default_factory=dict)
    metadata: dict[str, Any] = Field(default_factory=dict)


class ClientMemoryList(ClientDTO):
    """Bounded display metadata, excluding credentials, vectors and hashes."""

    role_id: str
    provider_revision: str
    status: Literal["ready", "disabled"]
    items: list[ClientMemoryItem]
    total: int
    page: int = 1
    page_size: int = 20
    filters: ClientMemoryFilters = Field(default_factory=ClientMemoryFilters)


class ClientMemoryDetail(ClientDTO):
    """The same safe metadata projection as the timeline, without embeddings."""

    role_id: str
    provider_revision: str
    status: Literal["ready", "disabled"]
    item: ClientMemoryItem | None


MEMORY_REQUEST_MODELS = {
    "memory.provider": ClientDTO,
    "roles.memory.documents": MemoryReadRequest,
    "roles.memory.semantic.list": MemoryListRequest,
    "roles.memory.semantic.detail": MemoryDetailRequest,
}
MEMORY_RESPONSE_MODELS = {
    "memory.provider": ClientMemoryProvider,
    "roles.memory.documents": ClientMemoryDocuments,
    "roles.memory.semantic.list": ClientMemoryList,
    "roles.memory.semantic.detail": ClientMemoryDetail,
}
