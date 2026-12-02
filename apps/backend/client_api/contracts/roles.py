"""Role management contracts shared by local and paired owners."""

from typing import Annotated, Any, ClassVar, Literal
from pydantic import Field, RootModel, model_validator
from pydantic.json_schema import SkipJsonSchema
from .base import ClientDTO
from .models import (
    ClientRole,
    ClientRoleCharacter,
    ClientRoleProfile,
    ClientImportProvenance,
    ClientRoleAssetCategory,
)
from .resources import ClientResource

RoleId = Annotated[
    str, Field(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]*$")
]
ExistingRoleId = Annotated[str, Field(min_length=1, max_length=128, pattern=r"\S")]
Effort = Literal["none", "low", "high", "max"]


class RolePatch(ClientDTO):
    """Omission leaves a field intact; only explicit clearing fields accept null."""

    nullable_fields: ClassVar[frozenset[str]] = frozenset()

    @model_validator(mode="before")
    @classmethod
    def reject_null(cls, value: Any) -> Any:
        if isinstance(value, dict) and any(
            item is None and key not in cls.nullable_fields
            for key, item in value.items()
        ):
            raise ValueError("字段不能为 null")
        return value


class RoleCharacterPatch(RolePatch):
    """Changed character fields, without imported attribution."""

    profile: str | SkipJsonSchema[None] = None
    personality: str | SkipJsonSchema[None] = None
    behavior_rules: str | SkipJsonSchema[None] = None
    response_constraints: str | SkipJsonSchema[None] = None
    nickname: str | SkipJsonSchema[None] = None


class RoleProfilePatch(RolePatch):
    """A partial character definition preserving the current provenance."""

    character: RoleCharacterPatch | SkipJsonSchema[None] = None


class RoleMoodPatch(RolePatch):
    """Mood bindings are changed by key; null removes an individual binding."""

    mood_catalog: list[str] | SkipJsonSchema[None] = None
    default_mood: str | SkipJsonSchema[None] = None
    mood_illustration_bindings: dict[str, str | None] | SkipJsonSchema[None] = None


class RoleRuntimePatch(RoleMoodPatch):
    """Host runtime settings, excluding opaque plugin configuration."""

    natural_chat_enabled: bool | SkipJsonSchema[None] = None
    nsfw_memory_enabled: bool | SkipJsonSchema[None] = None
    dialogue_model_registration_id: str | SkipJsonSchema[None] = None
    visual_model_registration_id: str | SkipJsonSchema[None] = None
    dialogue_model_effort: Effort | SkipJsonSchema[None] = None
    visual_model_effort: Effort | SkipJsonSchema[None] = None


class RoleFieldsPatch(RolePatch):
    """Only fields edited by this client are committed."""

    name: str | SkipJsonSchema[None] = None
    description: str | SkipJsonSchema[None] = None
    system_prompt: str | SkipJsonSchema[None] = None
    background: str | SkipJsonSchema[None] = None
    profile: RoleProfilePatch | SkipJsonSchema[None] = None


class RoleCreateRequest(RolePatch):
    """Create the client's stable draft identity once."""

    role_id: RoleId
    name: str
    system_prompt: str
    description: str | SkipJsonSchema[None] = None
    background: str | SkipJsonSchema[None] = None
    profile: RoleProfilePatch | SkipJsonSchema[None] = None
    runtime_patch: RoleRuntimePatch | SkipJsonSchema[None] = None
    avatar_attachment_id: str | SkipJsonSchema[None] = None


class RoleUpdateRequest(RolePatch):
    """Patch one existing role using prepared assets."""

    role_id: ExistingRoleId
    fields: RoleFieldsPatch | SkipJsonSchema[None] = None
    runtime_patch: RoleRuntimePatch | SkipJsonSchema[None] = None
    avatar_attachment_id: str | SkipJsonSchema[None] = None


class LocalRoleUpdateRequest(RolePatch):
    """Private adapter preserving existing atomic plugin role contributions."""

    update: RoleUpdateRequest
    plugin_drafts: dict[str, dict[str, Any]] | SkipJsonSchema[None] = None
    runtime_set: dict[str, Any] | SkipJsonSchema[None] = None
    runtime_unset: list[str] | SkipJsonSchema[None] = None


class RoleDeleteRequest(ClientDTO):
    """Delete one current role through its owning cleanup chain."""

    role_id: ExistingRoleId


class PreparedRoleAssets(ClientDTO):
    """Use role-bound prepared uploads, never file paths."""

    kind: Literal["prepared"]
    attachment_ids: Annotated[list[str], Field(min_length=1, max_length=8)]


class MessageRoleAsset(ClientDTO):
    """Use an existing image verified by its persisted message owner."""

    kind: Literal["message_image"]
    resource_id: str


class RoleAssetsAddRequest(RolePatch):
    """Add owned images to a current role category."""

    role_id: ExistingRoleId
    category_id: str | SkipJsonSchema[None] = None
    source: PreparedRoleAssets | MessageRoleAsset


class RoleAssetsUpdateRequest(RolePatch):
    """Edit exact current asset keys and their presentation bindings."""

    nullable_fields = frozenset({"avatar_asset_key", "chat_background_asset_key"})
    role_id: ExistingRoleId
    asset_categories: list[ClientRoleAssetCategory] | SkipJsonSchema[None] = None
    asset_category_bindings: dict[str, str | None] | SkipJsonSchema[None] = None
    removed_asset_keys: list[str] | SkipJsonSchema[None] = None
    avatar_asset_key: str | None = None
    chat_background_asset_key: str | None = None
    runtime_patch: RoleMoodPatch | SkipJsonSchema[None] = None


class RoleCardPreviewRequest(ClientDTO):
    """Preview one caller-owned role card preparation."""

    attachment_id: str


class RoleCardImportOverrides(RolePatch):
    """Override selected card fields; null explicitly clears its avatar."""

    nullable_fields = frozenset({"avatar_attachment_id"})
    name: str | SkipJsonSchema[None] = None
    description: str | SkipJsonSchema[None] = None
    system_prompt: str | SkipJsonSchema[None] = None
    profile: RoleProfilePatch | SkipJsonSchema[None] = None
    avatar_attachment_id: str | None = None


class RoleCardCommitRequest(RolePatch):
    """Commit an owned preview to its stable target identity."""

    import_id: str
    role_id: RoleId
    overrides: RoleCardImportOverrides | SkipJsonSchema[None] = None
    emotion_selections: dict[str, str] | SkipJsonSchema[None] = None


class RoleCardCancelByImportId(ClientDTO):
    """Release a preview whose response reached its applicant."""

    import_id: str


class RoleCardCancelByAttachmentId(ClientDTO):
    """Release an owned input's preview even when its response was lost."""

    attachment_id: str


class RoleCardCancelRequest(
    RootModel[RoleCardCancelByImportId | RoleCardCancelByAttachmentId]
):
    """Exactly one known preview identity or original prepared input is required."""


class RoleCardExportRequest(ClientDTO):
    """Produce one immutable snapshot for preview and download."""

    role_id: ExistingRoleId
    format: Literal["json", "png", "charx"]


class RoleCardReleaseRequest(ClientDTO):
    """Release one owned export snapshot."""

    export_id: str


class ClientRoleResult(ClientDTO):
    """The complete persisted role after a successful mutation."""

    role: ClientRole


class ClientRoleDeleteResult(ClientDTO):
    """Actual role, session and account cleanup outcomes."""

    deleted: bool
    session_deleted: bool
    deleted_accounts: list[str]


class ClientRoleModelOption(ClientDTO):
    """Safe model selection fields from the current configuration."""

    id: str
    model: str
    effort: Effort


class ClientRoleModelOptions(ClientDTO):
    """Available model registrations without credentials."""

    registrations: list[ClientRoleModelOption]


class ClientRoleCardImportReport(ClientDTO):
    """Existing parser adaptation and unsupported-content report."""

    adapted_fields: list[str]
    discarded_fields: list[str]
    unsupported_macros: list[str]
    unsupported_resources: list[str]
    unsupported_rules: list[str]


class ClientRoleCardImportAsset(ClientDTO):
    """Original card metadata and an optional owned thumbnail."""

    asset_id: str
    kind: str
    name: str | None
    path: str
    media_type: str | None
    size: int | None
    preview_resource: ClientResource | None


class ClientRoleCardImportPreview(ClientDTO):
    """A caller-owned parsed role card and its full import choices."""

    import_id: str
    name: str
    description: str
    system_prompt: str
    profile: ClientRoleProfile
    provenance: ClientImportProvenance | None
    report: ClientRoleCardImportReport
    assets: list[ClientRoleCardImportAsset]


class ClientRoleCardExportAsset(ClientDTO):
    """A small display preview from the same immutable export snapshot."""

    preview_url: str
    labels: list[str]


class ClientRoleCardExportPreview(ClientDTO):
    """Preview and download refer to the same bounded export identity."""

    export_id: str
    name: str
    description: str
    format: Literal["json", "png", "charx"]
    size: int
    character: ClientRoleCharacter
    assets: list[ClientRoleCardExportAsset]
    resource: ClientResource


class ClientRoleCardCancelled(ClientDTO):
    """Whether the requested import was cancelled."""

    cancelled: bool


class ClientRoleCardReleased(ClientDTO):
    """Whether the requested export was released."""

    released: bool


ROLE_REQUEST_MODELS = {
    "roles.create": RoleCreateRequest,
    "roles.update": RoleUpdateRequest,
    "roles.delete": RoleDeleteRequest,
    "roles.assets.add": RoleAssetsAddRequest,
    "roles.assets.update": RoleAssetsUpdateRequest,
    "roles.modelOptions": ClientDTO,
    "roles.cardImport.preview": RoleCardPreviewRequest,
    "roles.cardImport.commit": RoleCardCommitRequest,
    "roles.cardImport.cancel": RoleCardCancelRequest,
    "roles.cardExport.preview": RoleCardExportRequest,
    "roles.cardExport.release": RoleCardReleaseRequest,
}
ROLE_RESPONSE_MODELS = {
    "roles.create": ClientRoleResult,
    "roles.update": ClientRoleResult,
    "roles.delete": ClientRoleDeleteResult,
    "roles.assets.add": ClientRoleResult,
    "roles.assets.update": ClientRoleResult,
    "roles.modelOptions": ClientRoleModelOptions,
    "roles.cardImport.preview": ClientRoleCardImportPreview,
    "roles.cardImport.commit": ClientRoleResult,
    "roles.cardImport.cancel": ClientRoleCardCancelled,
    "roles.cardExport.preview": ClientRoleCardExportPreview,
    "roles.cardExport.release": ClientRoleCardReleased,
}
