"""One strict request contract for owner clients over either transport."""

from .domains import DOMAIN_REQUEST_MODELS
from .phone import PHONE_REQUEST_MODELS
from .memory import MEMORY_REQUEST_MODELS
from .management import INSTANCE_REQUEST_MODELS
from typing import Annotated, Any
from .resources import FilePurpose
from .notifications import NotificationPageRequest, NotificationReadRequest

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationError,
    field_validator,
    model_validator,
)
from pydantic.json_schema import SkipJsonSchema

from .roles import ROLE_REQUEST_MODELS
from .settings import SETTINGS_REQUEST_MODELS

CLIENT_API_VERSION = 9
Identifier = Annotated[str, Field(min_length=1, max_length=128, pattern=r"\S")]


class ClientPayload(BaseModel):
    """Reject coercions and fields outside a business operation's contract."""

    model_config = ConfigDict(strict=True, extra="forbid")


class RoleRequest(ClientPayload):
    """Address the role's main conversation; never accept arbitrary session keys."""

    role_id: Identifier


class PageRequest(RoleRequest):
    """Read one bounded page preceding a persisted sequence cursor."""

    before_seq: Annotated[int, Field(ge=1, le=2**63 - 1)] | None = None
    limit: Annotated[int, Field(ge=1, le=100)] = 50


class SearchRequest(ClientPayload):
    """Search current roles' main chats, with visibility before paging."""

    query: Annotated[str, Field(min_length=1, max_length=4096, pattern=r"\S")]
    role_id: Identifier | None = None
    limit: Annotated[int, Field(ge=1, le=100)] = 20
    offset: Annotated[int, Field(ge=0, le=2**63 - 1)] = 0


class AroundRequest(RoleRequest):
    """Locate one persisted message belonging to this role's main chat."""

    message_id: Annotated[str, Field(min_length=1, pattern=r"\S")]
    context: Annotated[int, Field(ge=0, le=100)] = 5


class SendRequest(RoleRequest):
    """Submit text and opaque host-prepared attachments with optional legacy IDs."""

    content: str = ""
    media: Annotated[list[str], Field(max_length=8)] = Field(default_factory=list)
    # Missing legacy fields are omitted with exclude_unset, not serialized as
    # null. Explicitly supplied identities and quote fields must remain strings.
    turn_id: Identifier | SkipJsonSchema[None] = None
    client_message_id: Identifier | SkipJsonSchema[None] = None
    operation_id: Identifier | SkipJsonSchema[None] = None
    reply_to_message_id: Identifier | SkipJsonSchema[None] = None
    reply_to_content: Annotated[str, Field(min_length=1)] | SkipJsonSchema[None] = None
    reply_to_sender: (
        Annotated[str, Field(min_length=1, max_length=256)] | SkipJsonSchema[None]
    ) = None

    @field_validator(
        "turn_id",
        "client_message_id",
        "operation_id",
        "reply_to_message_id",
        "reply_to_content",
        "reply_to_sender",
        mode="before",
    )
    @classmethod
    def reject_explicit_null(cls, value: object) -> object:
        """None represents omission internally, never an admitted wire value."""
        if value is None:
            raise ValueError("字段不能为 null")
        return value

    @model_validator(mode="after")
    def require_content(self) -> "SendRequest":
        """An empty draft must never be accepted as a turn."""
        if not self.content.strip() and not self.media:
            raise ValueError("消息不能为空")
        if any(not item or len(item) > 4096 for item in self.media):
            raise ValueError("附件引用无效")
        return self


class OperationRequest(RoleRequest):
    """Resolve a previously submitted operation without repeating side effects."""

    operation_id: Identifier


class CancelRequest(RoleRequest):
    """Cancel exactly one turn in a role's main conversation."""

    turn_id: Identifier


class RetryRequest(RoleRequest):
    """Retry the original failed user row under a fresh turn identity."""

    user_message_id: Annotated[str, Field(min_length=1, pattern=r"\S")]
    turn_id: Identifier


class FilePolicyRequest(ClientPayload):
    """Select one explicit owner-defined file purpose."""

    purpose: FilePurpose


class FilesRequest(ClientPayload):
    """Address prepared inputs belonging to the authenticated caller."""

    attachment_ids: Annotated[list[str], Field(min_length=1, max_length=32)]


class ResourcesRequest(ClientPayload):
    """Address signed resources without accepting filesystem paths."""

    refs: Annotated[list[str], Field(min_length=1, max_length=100)]


REQUEST_MODELS: dict[str, type[BaseModel]] = {
    **INSTANCE_REQUEST_MODELS,
    **DOMAIN_REQUEST_MODELS,
    **PHONE_REQUEST_MODELS,
    **MEMORY_REQUEST_MODELS,
    **ROLE_REQUEST_MODELS,
    **SETTINGS_REQUEST_MODELS,
    "files.policy": FilePolicyRequest,
    "files.describe": FilesRequest,
    "files.discard": FilesRequest,
    "resources.describe": ResourcesRequest,
    "roles.list": ClientPayload,
    "notifications.sync": ClientPayload,
    "notifications.page": NotificationPageRequest,
    "notifications.read": NotificationReadRequest,
    "session.openByRole": RoleRequest,
    "session.sync": RoleRequest,
    "session.messagesPage": PageRequest,
    "session.search": SearchRequest,
    "session.messagesAround": AroundRequest,
    "session.imageHistory": RoleRequest,
    "chat.context.status": RoleRequest,
    "chat.context.compact": RoleRequest,
    "chat.send": SendRequest,
    "chat.operation": OperationRequest,
    "chat.cancel": CancelRequest,
    "chat.retry": RetryRequest,
}


def validate_payload(method: str, payload: object) -> dict[str, Any]:
    """Validate once while preserving omitted values used by durable fingerprints."""
    try:
        model = REQUEST_MODELS[method].model_validate(payload)
    except ValidationError as exc:
        errors = exc.errors(include_input=False, include_url=False)
        field = ".".join(str(part) for part in errors[0]["loc"]) or "payload"
        raise ValueError(f"请求参数无效: {field}") from None
    # Do not materialize optional defaults: a persisted fingerprint distinguishes
    # omitted input from an explicitly supplied empty string/list.
    return model.model_dump(exclude_unset=True)
