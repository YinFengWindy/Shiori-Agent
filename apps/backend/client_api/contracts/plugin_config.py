"""Safe schema editing and private atomic SDK writes share one transaction."""

import json
from typing import Annotated, Any, Literal
from pydantic import ConfigDict, Field, field_validator, model_validator
from .base import ClientDTO
from .instance_common import InstanceIdentity, InstanceOperationRequest

ConfigPath = Annotated[list[str], Field(min_length=1, max_length=16)]
DisplayPath = list[str | int]


def check_config_path(path: list[str]) -> list[str]:
    """Bound UTF-8 keys without confusing object keys with array indices."""
    if any(not key or len(key.encode("utf-8")) > 128 for key in path):
        raise ValueError("配置字段路径无效")
    if sum(len(key.encode("utf-8")) + 1 for key in path) > 1024:
        raise ValueError("配置字段路径过长")
    return path


def check_changed_value(value: Any, depth: int = 0, count: list[int] | None = None):
    """Bound newly submitted JSON only, never unchanged private configuration."""
    count = [0] if count is None else count
    count[0] += 1
    if depth > 16 or count[0] > 8192:
        raise ValueError("配置值超过处理限制")
    if isinstance(value, list):
        if len(value) > 4096:
            raise ValueError("配置数组超过处理限制")
        for item in value:
            check_changed_value(item, depth + 1, count)
    elif isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise ValueError("配置键必须是文本")
            check_changed_value(item, depth + 1, count)
    elif value is not None and type(value) not in (str, int, float, bool):
        raise ValueError("配置值必须是 JSON")


class ConfigKeep(ClientDTO):
    """Retain the exact private raw value, including references."""

    action: Literal["keep"]


class ConfigClear(ClientDTO):
    """Explicitly clear only when the actual model and TOML can represent it."""

    action: Literal["clear"]


class ConfigReplace(ClientDTO):
    """New protected input; never echo it in snapshots, logs or public errors."""

    action: Literal["replace"]
    value: Any

    @field_validator("value")
    @classmethod
    def meaningful(cls, value):
        """Empty strings/null use explicit clear rather than a disguised replacement."""
        if value is None or isinstance(value, str) and not value.strip():
            raise ValueError("受保护值替换不能为空")
        check_changed_value(value)
        return value


ConfigProtectedEdit = ConfigKeep | ConfigReplace | ConfigClear


class ConfigProtectedDecision(ClientDTO):
    """A protected position inside a whole atomic replacement, never an index patch."""

    relative_path: Annotated[DisplayPath, Field(max_length=16)]
    edit: ConfigProtectedEdit


class ConfigChangePath(ClientDTO):
    """Object-key write paths never descend through arrays."""

    path: ConfigPath
    _path = field_validator("path")(check_config_path)


class ConfigSet(ConfigChangePath):
    """Replace an ordinary leaf or one entire revision-checked atomic value."""

    kind: Literal["set"]
    value: Any
    expected_field_revision: InstanceIdentity | None = None
    protected_decisions: list[ConfigProtectedDecision] = Field(default_factory=list)


class ConfigUnset(ConfigChangePath):
    """Remove an ordinary field after explicit protected-descendant clear decisions."""

    kind: Literal["unset"]
    expected_field_revision: InstanceIdentity | None = None
    protected_decisions: list[ConfigProtectedDecision] = Field(default_factory=list)


class ConfigProtectedChange(ConfigChangePath):
    """An explicit keep/replace/clear on a protected object path."""

    kind: Literal["protected"]
    edit: ConfigProtectedEdit
    expected_field_revision: InstanceIdentity | None = None


ConfigChange = ConfigSet | ConfigUnset | ConfigProtectedChange


class PluginConfigRead(ClientDTO):
    """Select one actual candidate without exposing its private path."""

    candidate_ref: InstanceIdentity


class PluginConfigPatch(InstanceOperationRequest):
    """Changed fields merged against committed raw state inside the apply lock."""

    candidate_ref: InstanceIdentity
    schema_revision: InstanceIdentity
    base_config_revision: InstanceIdentity
    changes: Annotated[list[ConfigChange], Field(min_length=1, max_length=256)]

    @model_validator(mode="after")
    def bounded(self):
        """Enforce the entire public payload/action/value budget before effects."""
        if (
            len(
                json.dumps(
                    self.model_dump(),
                    ensure_ascii=False,
                    separators=(",", ":"),
                    allow_nan=False,
                ).encode()
            )
            > 48 * 1024
        ):
            raise ValueError("配置修改超过 48 KiB")
        actions = len(self.changes)
        count = [0]
        for change in self.changes:
            if isinstance(change, ConfigSet):
                check_changed_value(change.value, count=count)
            if isinstance(change, (ConfigSet, ConfigUnset)):
                actions += len(change.protected_decisions)
                for decision in change.protected_decisions:
                    if isinstance(decision.edit, ConfigReplace):
                        check_changed_value(decision.edit.value, count=count)
            elif isinstance(change.edit, ConfigReplace):
                check_changed_value(change.edit.value, count=count)
        if actions > 256:
            raise ValueError("配置修改动作过多")
        return self


class ClientProtectedField(ClientDTO):
    """Public presence; available=None means opaque/unknown, never confirmed absence."""

    path: DisplayPath
    kind: Literal["empty", "literal", "reference"]
    configured: bool
    available: bool | None
    opaque: bool = False


class ClientAtomicConfigField(ClientDTO):
    """A complete field revision, bound to its actual raw value and location."""

    path: ConfigPath
    field_revision: str
    contains_protected: bool


class ClientPluginConfigProjection(ClientDTO):
    """Bounded safe form content, produced by the same policy used for patch enforcement."""

    model_config = ConfigDict(strict=True, extra="forbid", serialize_by_alias=True)

    status: Literal["editable", "unsupported"]
    reason: str
    schema_data: dict[str, Any] | None = Field(alias="schema")
    values: dict[str, Any]
    protected_fields: list[ClientProtectedField]
    atomic_fields: list[ClientAtomicConfigField]


class ClientPluginConfigSnapshot(ClientPluginConfigProjection):
    """Projection and identities captured from the same committed configuration."""

    epoch: str
    generation: int
    candidate_ref: str
    plugin_id: str
    schema_revision: str
    config_revision: str


class PluginConfigPatchLocal(ClientDTO):
    """Private SDK top-level merge, preserving nested replacement and private budgets."""

    plugin_id: InstanceIdentity
    patch: dict[str, Any]
    operation_id: InstanceIdentity
    expected_generation: int | None = None


class PluginConfigLocalResult(ClientDTO):
    """The original full private result retained by the settings operation memo."""

    plugin_id: str
    values: dict[str, Any]
    env_status: dict[str, str]
    generation: int
    changed: bool
    reloaded_plugins: list[str] = Field(default_factory=list)


class ClientPluginConfigUpdated(ClientDTO):
    """Safe invalidation contains identities, never saved or submitted values."""

    epoch: str
    candidate_ref: str
    schema_revision: str
    config_revision: str
