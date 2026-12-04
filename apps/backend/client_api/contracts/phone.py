"""External-channel projections keep independent history and listening cursors."""

from typing import Annotated, Literal
from pydantic import Field, model_validator
from pydantic.json_schema import SkipJsonSchema
from .base import ClientDTO
from .domains import DomainRoleRequest, Text
from .resources import ClientResource


class PhoneThreadRequest(DomainRoleRequest):
    """An owned, unarchived network thread; persisted IDs have no invented bound."""

    thread_id: Text


class PhonePageRequest(PhoneThreadRequest):
    """A bounded page in exactly one of the two independent sequence stores."""

    before_seq: Annotated[int, Field(ge=1, le=2**63 - 1)] | None = None
    limit: Annotated[int, Field(ge=1, le=100)] = 50


class PhoneNoteRequest(PhoneThreadRequest):
    """Replace the external conversation note."""

    note: str


class PhoneMemberRequest(PhoneThreadRequest):
    """A non-user member actually seen in this thread."""

    sender_id: Text


class PhoneMemberSaveRequest(PhoneMemberRequest):
    """Only submitted fields change; nickname and thread history are retained."""

    brief: str | SkipJsonSchema[None] = None
    profile: str | SkipJsonSchema[None] = None

    @model_validator(mode="after")
    def edited_fields(self):
        """At least one editable field must be present and non-null."""
        fields = self.model_fields_set & {"brief", "profile"}
        if not fields or any(getattr(self, key) is None for key in fields):
            raise ValueError("成员修改不能为空或包含 null")
        return self


class PhoneListeningSetRequest(PhoneThreadRequest):
    """The operator is always server-owned user."""

    enabled: bool


class PhoneListeningCapRequest(PhoneThreadRequest):
    """Null inherits the current global cap."""

    daily_cap: Annotated[int, Field(ge=1)] | None


class PhoneListeningDefaultsRequest(ClientDTO):
    """Set a positive global listening default."""

    default_daily_cap: Annotated[int, Field(ge=1)]


class ClientPhoneMention(ClientDTO):
    """A structural mention with the current known display name."""

    id: str
    name: str | None


class ClientPhoneQuote(ClientDTO):
    """Persisted quote slots are independent of the quoting message's own media."""

    sender_id: str | None
    name: str | None
    content: str
    media: list[str]
    media_items: list[ClientResource]


class ClientPhoneMessage(ClientDTO):
    """A channel or listening row, never a fabricated main-chat message."""

    id: str
    seq: int | None
    sender: Literal["role", "other"]
    sender_id: str | None
    sender_name: str | None
    sender_is_user: bool
    sender_avatar_abs: str | None
    sender_avatar_resource: ClientResource | None
    mentions: list[ClientPhoneMention]
    quote: ClientPhoneQuote | None
    content: str
    media: list[str]
    media_items: list[ClientResource]
    timestamp: str
    listened: bool


class ClientPhonePreview(ClientDTO):
    """Exact existing lightweight preview without private source metadata."""

    role: str
    content: str
    timestamp: str
    has_media: bool
    sender_name: str | None


class ClientPhoneConversation(ClientDTO):
    """An external thread and its currently registered account, if any."""

    thread_id: str
    account_id: str | None
    channel: str
    chat_type: Literal["group", "private"] | None
    display_name: str
    avatar_abs: str | None
    avatar_resource: ClientResource | None
    is_user_chat: bool
    listening_supported: bool
    last_message: ClientPhonePreview


class ClientPhoneConversations(ClientDTO):
    """Nonempty current channel conversations sorted by actual message time."""

    conversations: list[ClientPhoneConversation]


class ClientPhonePage(ClientDTO):
    """Independent per-stream pagination, with no invented read revision."""

    thread_id: str
    messages: list[ClientPhoneMessage]
    has_more: bool
    next_before_seq: int | None


class ClientPhoneNote(ClientDTO):
    """The persisted external note."""

    thread_id: str
    note: str


class ClientPhoneActivity(ClientDTO):
    """Read-only recent external activity."""

    thread_id: str
    recent_activity: str


class ClientPhoneMember(ClientDTO):
    """Role/channel/sender profile shared across its observed threads."""

    channel: str
    sender_id: str
    call_name: str
    nicknames: list[str]
    brief: str
    profile: str


class ClientPhoneMembers(ClientDTO):
    """Non-user profiles belonging to this thread."""

    thread_id: str
    members: list[ClientPhoneMember]


class ClientPhoneMemberResult(ClientDTO):
    """Missing is distinct from a failed read."""

    member: ClientPhoneMember | None


class ClientPhoneMemberDeleted(ClientDTO):
    """Deleted role/channel/sender profile across its threads."""

    channel: str
    sender_id: str


class ClientListeningToggle(ClientDTO):
    """An actual switch transition; repeated values do not add rows."""

    enabled: bool
    operator: str
    at: str


class ClientListeningState(ClientDTO):
    """Effective listening configuration with latest twenty transitions."""

    thread_id: str
    enabled: bool
    daily_cap: int | None
    default_daily_cap: int
    toggles: list[ClientListeningToggle]


class ClientListeningDefaults(ClientDTO):
    """The process-owned persisted listening default."""

    default_daily_cap: int


class ClientPhoneUpdated(DomainRoleRequest):
    """Exact rows committed to a currently owned external thread."""

    thread_id: str
    conversation: ClientPhoneConversation
    messages: list[ClientPhoneMessage]


class ClientListeningHeard(DomainRoleRequest):
    """A real committed listening record."""

    thread_id: str
    message: ClientPhoneMessage


class ClientExternalMemoryUpdated(DomainRoleRequest):
    """Durable external layers changed; empty thread invalidates the role."""

    thread_id: str = ""


class ClientListeningUpdated(ClientDTO):
    """A real listening switch/cap change; omitted scope means global defaults."""

    role_id: str = ""
    thread_id: str = ""


PHONE_REQUEST_MODELS = {
    "phone.conversations.list": DomainRoleRequest,
    "phone.conversation.messages": PhonePageRequest,
    "phone.conversation.note": PhoneThreadRequest,
    "phone.conversation.note.save": PhoneNoteRequest,
    "phone.conversation.activity": PhoneThreadRequest,
    "phone.conversation.members": PhoneThreadRequest,
    "phone.member.profile": PhoneMemberRequest,
    "phone.member.profile.save": PhoneMemberSaveRequest,
    "phone.member.profile.delete": PhoneMemberRequest,
    "phone.listening.messages": PhonePageRequest,
    "phone.listening.state": PhoneThreadRequest,
    "phone.listening.set": PhoneListeningSetRequest,
    "phone.listening.cap.set": PhoneListeningCapRequest,
    "phone.listening.defaults": ClientDTO,
    "phone.listening.defaults.save": PhoneListeningDefaultsRequest,
}
PHONE_RESPONSE_MODELS = {
    "phone.conversations.list": ClientPhoneConversations,
    "phone.conversation.messages": ClientPhonePage,
    "phone.conversation.note": ClientPhoneNote,
    "phone.conversation.note.save": ClientPhoneNote,
    "phone.conversation.activity": ClientPhoneActivity,
    "phone.conversation.members": ClientPhoneMembers,
    "phone.member.profile": ClientPhoneMemberResult,
    "phone.member.profile.save": ClientPhoneMemberResult,
    "phone.member.profile.delete": ClientPhoneMemberDeleted,
    "phone.listening.messages": ClientPhonePage,
    "phone.listening.state": ClientListeningState,
    "phone.listening.set": ClientListeningState,
    "phone.listening.cap.set": ClientListeningState,
    "phone.listening.defaults": ClientListeningDefaults,
    "phone.listening.defaults.save": ClientListeningDefaults,
}
PHONE_EVENT_MODELS = {
    "phone.conversation.updated": ClientPhoneUpdated,
    "phone.listening.heard": ClientListeningHeard,
    "phone.memory.updated": ClientExternalMemoryUpdated,
    "phone.listening.updated": ClientListeningUpdated,
}
