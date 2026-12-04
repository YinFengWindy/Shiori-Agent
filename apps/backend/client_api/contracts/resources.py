"""Common resource identities and file preparation data."""

from typing import Literal
from .base import ClientDTO

FilePurpose = Literal["chat", "role_asset", "role_card", "plugin_package"]


class ClientResource(ClientDTO):
    """Stable owning position; a delivery URL is never its identity."""

    id: str
    version: str
    name: str
    mime_type: str
    kind: Literal["image", "audio", "file"]
    size_bytes: int | None
    availability: Literal["available", "missing"]
    source_id: str | None
    url: str | None


class ClientRoleResource(ClientDTO):
    """A role asset keeps its own key even when the file is unavailable."""

    asset_key: str
    resource: ClientResource


class ClientPreparedAttachment(ClientDTO):
    """A scoped, expiring input retained separately from committed history."""

    attachment_id: str
    resource: ClientResource
    purpose: FilePurpose
    expires_at: str


class ClientFilePolicy(ClientDTO):
    """The same file-selection and validation limits on every device."""

    purpose: FilePurpose
    extensions: list[str]
    mime_types: list[str]
    max_file_bytes: int
    max_count: int
    max_image_pixels: int


class ClientResourcesResult(ClientDTO):
    """Refresh resource metadata and delivery without changing identity."""

    resources: list[ClientResource]


class ClientPreparedAttachmentsResult(ClientDTO):
    """Resolve previously prepared files without uploading them again."""

    attachments: list[ClientPreparedAttachment]


class DiscardAttachmentsResult(ClientDTO):
    """IDs discarded by their authenticated owner."""

    discarded: list[str]


class ClientLocalResource(ClientDTO):
    """Private native delivery: recheck both requested and canonical file identity."""

    path: str
    canonical_path: str
    mime_type: str
    name: str
    size_bytes: int
    version: str
    device: str
    inode: str
    read_limit_bytes: int


class ChatFileContext(ClientDTO):
    """An attachment for an existing role conversation."""

    purpose: Literal["chat"]
    roleId: str


class RoleFileContext(ClientDTO):
    """An asset for an existing role."""

    purpose: Literal["role_asset"]
    roleId: str


class RoleDraftFileContext(ClientDTO):
    """An asset bound to the stable identity of a not-yet-created role."""

    purpose: Literal["role_asset"]
    roleDraftId: str


class RoleCardFileContext(ClientDTO):
    """A card preparation independent of the eventual role."""

    purpose: Literal["role_card"]


class PluginPackageFileContext(ClientDTO):
    """One package preparation independent of any role."""

    purpose: Literal["plugin_package"]


ClientFileContext = (
    ChatFileContext
    | RoleFileContext
    | RoleDraftFileContext
    | RoleCardFileContext
    | PluginPackageFileContext
)


class LocalFileImportRequest(ClientDTO):
    """Private native selection forwarded to the common preparation owner."""

    source: str
    name: str
    context: ClientFileContext


class ClientResourceSaveResult(ClientDTO):
    """Actual device outcome; browser dispatch never claims disk success."""

    status: Literal["saved", "download-requested", "cancelled"]
