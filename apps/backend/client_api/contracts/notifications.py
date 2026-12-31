"""Typed, owner-only notification projection. No arbitrary message metadata or paths."""

from typing import Annotated, Literal

from pydantic import Field, model_validator

from .base import ClientDTO
from .resources import ClientResource

Cursor = Annotated[int, Field(ge=-1, le=2**53 - 1)]
Key = Annotated[str, Field(min_length=1, max_length=512, pattern=r"\S")]


class NotificationScope(ClientDTO):
    """A session key alone can be reused after deletion."""

    role_id: Key
    session_key: Key
    generation: Key


class NotificationReadRequest(ClientDTO):
    """Identify the saved row actually seen, including its timestamp on retry."""

    role_id: Key
    session_key: Key
    message_id: Key
    timestamp: Key


class NotificationProgress(NotificationScope):
    """Monotonic shared state, independent from each endpoint's delivery cursor."""

    read_through_seq: Cursor


class NotificationReadState(NotificationProgress):
    """Bind read events to the same creation time carried by chat projections."""

    created_at: str


class NotificationHead(NotificationProgress):
    """Snapshot boundary and invalidation token for one visible conversation."""

    head_seq: Cursor
    revision: int


class NotificationSnapshot(ClientDTO):
    """Use one consistent catalog to baseline both existing and empty sessions."""

    instance_id: Key
    sessions: list[NotificationHead]


class NotificationPageRequest(NotificationScope):
    """Scan (after, through] and independently revalidate previous system alerts."""

    after_seq: Cursor
    through_seq: Cursor
    active_ids: Annotated[list[Key], Field(max_length=32)]

    @model_validator(mode="after")
    def check_range(self) -> "NotificationPageRequest":
        """A reversed scan must not roll a device cursor back."""
        if self.after_seq > self.through_seq:
            raise ValueError("通知范围无效")
        return self


class NotificationItem(ClientDTO):
    """Only resources from the existing grant-scoped projection cross this boundary."""

    message_id: Key
    seq: Annotated[int, Field(ge=0, le=2**53 - 1)]
    role_name: str
    preview: Annotated[str, Field(max_length=160)]
    kind: Literal["text", "image", "cg"]
    avatar: ClientResource | None
    image: ClientResource | None


class NotificationPage(ClientDTO):
    """The scan watermark advances over gaps; active contains only still-unread rows."""

    items: Annotated[list[NotificationItem], Field(max_length=32)]
    active: Annotated[list[NotificationItem], Field(max_length=32)]
    scanned_through: Cursor
    read_through_seq: Cursor
