"""Structured host configuration without persisted secrets or TOML documents."""

from typing import Annotated, Any, ClassVar, Literal

from pydantic import Field, RootModel, model_validator
from pydantic.json_schema import SkipJsonSchema

from .base import ClientDTO
from .roles import Effort

SettingsIdentity = Annotated[str, Field(min_length=1, max_length=128, pattern=r"\S")]
RegistrationId = Annotated[
    str,
    Field(
        pattern=r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
    ),
]
PositiveInt = Annotated[int, Field(gt=0)]
NonnegativeInt = Annotated[int, Field(ge=0)]
Ratio = Annotated[float, Field(gt=0, lt=1)]


class KeepCredential(ClientDTO):
    """Preserve the current raw credential, including an environment reference."""

    action: Literal["keep"]


class ReplaceCredential(ClientDTO):
    """A new secret lives only in the authenticated attempt, never in a snapshot."""

    action: Literal["replace"]
    value: Annotated[str, Field(min_length=1, pattern=r"\S")]


class ClearCredential(ClientDTO):
    """Explicitly remove the saved credential."""

    action: Literal["clear"]


CredentialEdit = KeepCredential | ReplaceCredential | ClearCredential


class SettingsPatchFields(ClientDTO):
    """Omission preserves values; only documented capacity fields accept null."""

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


class ModelFieldsPatch(SettingsPatchFields):
    """Changed registration fields; null removes a configured capacity."""

    nullable_fields = frozenset(
        {"model_context_window", "model_auto_compact_token_limit"}
    )
    provider: str | SkipJsonSchema[None] = None
    base_url: str | SkipJsonSchema[None] = None
    model: str | SkipJsonSchema[None] = None
    effort: Effort | SkipJsonSchema[None] = None
    model_context_window: PositiveInt | None = None
    model_auto_compact_token_limit: PositiveInt | None = None
    credential: CredentialEdit | SkipJsonSchema[None] = None


class ModelCreate(ClientDTO):
    """A stable client-generated registration identity and its initial fields."""

    id: RegistrationId
    provider: str
    base_url: str
    model: str
    credential: ReplaceCredential | ClearCredential
    effort: Effort = "none"
    model_context_window: PositiveInt | None = None
    model_auto_compact_token_limit: PositiveInt | None = None


class ModelUpdate(ClientDTO):
    """Patch an existing registration instead of replacing the registry."""

    id: SettingsIdentity
    patch: ModelFieldsPatch


class ModelReference(ClientDTO):
    """One exact role slot acknowledged when removing a model."""

    role_id: SettingsIdentity
    slot: Literal["dialogue", "visual"]


class ModelRemoval(ClientDTO):
    """Only confirmed slots still referencing this model may be unbound."""

    id: SettingsIdentity
    confirmed_references: list[ModelReference]


class ModelChanges(SettingsPatchFields):
    """Separate create, update and removal operations under the settings lock."""

    create: list[ModelCreate] | SkipJsonSchema[None] = None
    update: list[ModelUpdate] | SkipJsonSchema[None] = None
    remove: list[ModelRemoval] | SkipJsonSchema[None] = None


class AdvancedSettingsPatch(SettingsPatchFields):
    """All host-owned advanced fields; unmentioned plugin and wiring data stays intact."""

    max_tokens: PositiveInt | SkipJsonSchema[None] = None
    max_iterations: NonnegativeInt | SkipJsonSchema[None] = None
    search_enabled: bool | SkipJsonSchema[None] = None
    spawn_enabled: bool | SkipJsonSchema[None] = None
    memory_window: int | SkipJsonSchema[None] = None
    summary_token_limit: PositiveInt | SkipJsonSchema[None] = None
    compaction_retained_turns: NonnegativeInt | SkipJsonSchema[None] = None
    trigger_ratio: Ratio | SkipJsonSchema[None] = None
    target_ratio: Ratio | SkipJsonSchema[None] = None
    safety_margin_tokens: NonnegativeInt | SkipJsonSchema[None] = None
    dev_mode: bool | SkipJsonSchema[None] = None


class SettingsPatch(SettingsPatchFields):
    """Only fields changed by this client are committed."""

    models: ModelChanges | SkipJsonSchema[None] = None
    advanced: AdvancedSettingsPatch | SkipJsonSchema[None] = None
    streaming_enabled: bool | SkipJsonSchema[None] = None


class SettingsApplyRequest(ClientDTO):
    """The original logical attempt, retained unchanged across uncertain outcomes."""

    operation_id: SettingsIdentity
    expected_epoch: SettingsIdentity
    expected_generation: NonnegativeInt
    patch: SettingsPatch


class SettingsOperationRequest(ClientDTO):
    """Look up a receipt in the caller's original process and authorization scope."""

    operation_id: SettingsIdentity
    expected_epoch: SettingsIdentity


class ModelCredentialReadLocal(ClientDTO):
    """Identify one registration in the editor's current settings snapshot."""

    id: SettingsIdentity
    expected_epoch: SettingsIdentity
    expected_generation: NonnegativeInt


class ModelCredentialLocalValue(ClientDTO):
    """Raw TOML field returned to the requesting local editor only."""

    credential: str


class ModelRemovalPlanRequest(ClientDTO):
    """Read current references without reserving or deleting the registration."""

    id: SettingsIdentity


class ModelTestRequest(SettingsPatchFields):
    """Probe unsaved connection fields without persisting or echoing credentials."""

    registration_id: SettingsIdentity | SkipJsonSchema[None] = None
    provider: str
    base_url: str
    model: str
    credential: CredentialEdit | SkipJsonSchema[None] = None


class CredentialState(ClientDTO):
    """Credential availability only, without key fragments or reference names."""

    kind: Literal["empty", "literal", "reference"]
    configured: bool
    available: bool


class ClientModelRegistration(ClientDTO):
    """The effective editable registration with safe credential state."""

    id: str
    provider: str
    base_url: str
    model: str
    effort: Effort
    model_context_window: int | None
    model_auto_compact_token_limit: int | None
    credential: CredentialState


class ClientAdvancedSettings(ClientDTO):
    """Actual backend defaults, never renderer-invented settings values."""

    max_tokens: int
    max_iterations: int
    search_enabled: bool
    spawn_enabled: bool
    memory_window: int
    summary_token_limit: int
    compaction_retained_turns: int
    trigger_ratio: float
    target_ratio: float
    safety_margin_tokens: int
    dev_mode: bool


class ClientSettingsSnapshot(ClientDTO):
    """One published instance's host-editable configuration."""

    epoch: str
    generation: int
    models: list[ClientModelRegistration]
    advanced: ClientAdvancedSettings
    streaming_enabled: bool


class ClientSettingsApplied(ClientDTO):
    """Confirmed application; clients reread the current safe snapshot separately."""

    epoch: str
    generation: int
    changed: bool


class ClientSettingsOperationFound(ClientDTO):
    """A remembered success for this caller's exact original operation."""

    found: Literal[True]
    operation_id: str
    result: ClientSettingsApplied


class ClientSettingsOperationMissing(ClientDTO):
    """Missing or evicted results prove nothing about whether a write occurred."""

    found: Literal[False]
    operation_id: str
    epoch: str


class ClientSettingsOperation(
    RootModel[ClientSettingsOperationFound | ClientSettingsOperationMissing]
):
    """Only a found receipt establishes success; a miss stays unknown."""


class ClientModelReference(ModelReference):
    """Display name accompanies the exact slot used for confirmation."""

    role_name: str


class ClientModelRemovalPlan(ClientDTO):
    """Current roles affected by removing this registration."""

    epoch: str
    generation: int
    id: str
    references: list[ClientModelReference]


class ClientModelTestSuccess(ClientDTO):
    """One successful, non-persisted connection probe."""

    ok: Literal[True]
    latency_ms: int


class ClientModelTestFailure(ClientDTO):
    """A bounded, scrubbed provider failure which does not change bridge health."""

    ok: Literal[False]
    code: Literal[
        "credentials",
        "permission",
        "model",
        "rate_limit",
        "service",
        "timeout",
        "network",
        "upstream",
    ]
    message: str
    detail: str


class ClientModelTestResult(RootModel[ClientModelTestSuccess | ClientModelTestFailure]):
    """Probe outcome, separate from any persisted model save."""


SETTINGS_REQUEST_MODELS = {
    "settings.read": ClientDTO,
    "settings.apply": SettingsApplyRequest,
    "settings.operation": SettingsOperationRequest,
    "models.removalPlan": ModelRemovalPlanRequest,
    "models.test": ModelTestRequest,
}
SETTINGS_RESPONSE_MODELS = {
    "settings.read": ClientSettingsSnapshot,
    "settings.apply": ClientSettingsApplied,
    "settings.operation": ClientSettingsOperation,
    "models.removalPlan": ClientModelRemovalPlan,
    "models.test": ClientModelTestResult,
}
