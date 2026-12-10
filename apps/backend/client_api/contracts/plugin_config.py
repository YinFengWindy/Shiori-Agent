"""Private SDK contract for atomic plugin configuration writes."""

from typing import Any

from pydantic import Field

from .base import ClientDTO
from .instance_common import InstanceIdentity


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
