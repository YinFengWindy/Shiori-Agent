"""Safe plugin targets and caller-owned package preparation, distinct from private RPC."""

from typing import Literal
from pydantic import Field
from .base import ClientDTO
from .instance_common import InstanceIdentity, InstanceOperationRequest


class ClientPluginTarget(ClientDTO):
    """Compatibility fields added to the same actual private roster record."""

    candidate_ref: str | None
    trust_ref: str | None


class ClientPluginDiagnostic(ClientDTO):
    """Host-classified reason, never a raw plugin exception or path."""

    code: str
    message: str


class ClientPluginChatType(ClientDTO):
    """Safe static chat-kind declaration."""

    type: Literal["private", "group"]
    label: str
    chat_id_label: str
    chat_id_hint: str | None = None
    prefix: str | None = None


class ClientPluginChannel(ClientDTO):
    """Static channel availability without loading plugin UI."""

    name: str
    label: str
    contact_label: str | None
    instance_prefix: str | None = None
    chat_types: list[ClientPluginChatType]
    group_listening: bool = False


class ClientPluginDependency(ClientDTO):
    """Preserve both hard and optional dependency declarations."""

    plugin_id: str
    required: bool


class ClientPluginPending(ClientDTO):
    """Persisted pending application is not an in-flight runtime transaction."""

    action: Literal["install", "update", "uninstall"]
    version: str
    status: Literal["pending", "failed"]
    error: str


class ClientPluginCatalogEntry(ClientPluginTarget):
    """One exact live candidate or read-only source/journal row."""

    entry_ref: str
    plugin_id: str
    name: str
    description: str = Field(max_length=2048)
    version: str
    source: str
    location_label: str
    category: str
    state: str
    enabled: bool
    can_toggle: bool
    can_trust: bool
    trusted: bool
    supports_hot_unload: bool
    trust_pending_restart: bool
    activation_pending: bool
    renderer_failed: bool
    account_error_count: int = Field(ge=0)
    diagnostic: ClientPluginDiagnostic | None
    channels: list[ClientPluginChannel]
    dependencies: list[ClientPluginDependency]
    has_config_schema: bool
    has_custom_entry: bool
    account_managed_schema: bool
    can_uninstall: bool
    can_update: bool
    pending: ClientPluginPending | None


class ClientPluginCatalog(ClientDTO):
    """Safe catalog over the real runtime/plugin package owners."""

    epoch: str
    generation: int
    revision: str
    plugins: list[ClientPluginCatalogEntry]


class PluginEnableRequest(InstanceOperationRequest):
    """Toggle the exact displayed candidate through the existing settings owner."""

    candidate_ref: InstanceIdentity
    expected_generation: int
    enabled: bool


class PluginTrustRequest(InstanceOperationRequest):
    """Approve displayed content independently of enable intent."""

    candidate_ref: InstanceIdentity
    trust_ref: InstanceIdentity
    expected_generation: int
    enable: bool


class ClientPluginApplied(ClientDTO):
    """Actual management outcome including trust or restart-only partial state."""

    operation_id: str
    epoch: str
    generation: int
    changed: bool
    restart_required: bool = False
    trusted: bool | None = None
    activation: Literal["active", "disabled", "failed", "restart_required"] | None = (
        None
    )


class PackagePreviewRequest(InstanceOperationRequest):
    """Borrow one prepared ZIP from the authenticated caller."""

    attachment_id: InstanceIdentity
    candidate_ref: InstanceIdentity | None = None


class PackageByPreview(ClientDTO):
    """One scope-owned preview identity."""

    kind: Literal["preview"]
    preview_id: InstanceIdentity


class PackageByAttempt(ClientDTO):
    """Recover or cancel an original preview whose response was lost."""

    kind: Literal["attempt"]
    operation_id: InstanceIdentity
    attachment_id: InstanceIdentity


PackageSelector = PackageByPreview | PackageByAttempt


class PackageDescribeRequest(ClientDTO):
    """Describe original preparation before consulting a mutable catalog."""

    expected_epoch: InstanceIdentity
    selector: PackageSelector


class PackageCancelRequest(InstanceOperationRequest):
    """Release only an unconfirmed preparation; pending journals cannot be cancelled."""

    selector: PackageSelector


class PackageConfirmRequest(InstanceOperationRequest):
    """Recheck staged bytes, original target and competing journals before accepting."""

    preview_id: InstanceIdentity
    trust_ref: InstanceIdentity
    trusted: Literal[True]


class PackageUninstallRequest(InstanceOperationRequest):
    """Keep the original disable-before-journal cleanup ownership."""

    candidate_ref: InstanceIdentity
    expected_generation: int
    delete_data: bool


class ClientPackagePreview(ClientDTO):
    """Public package preview without staging paths or raw fingerprints."""

    preview_id: str
    attachment_id: str
    name: str
    plugin_id: str
    version: str
    previous_version: str
    action: Literal["install", "update", "uninstall"]
    expires_at: str
    expanded_bytes: int
    target_candidate_ref: str | None
    trust_ref: str


class ClientPackagePrepared(ClientDTO):
    """One immutable approved-for-display preview."""

    preview: ClientPackagePreview


class ClientPackageStatus(ClientDTO):
    """Absence means unknown, never permission to automatically extract again."""

    found: bool
    status: Literal["preview", "pending", "failed", "unknown"]
    preview: ClientPackagePreview | None = None
    error: str = ""


class ClientPackageAccepted(ClientDTO):
    """The journal owns this action until a new application session applies it."""

    operation_id: str
    plugin_id: str
    status: Literal["pending"] = "pending"
    restart_required: Literal[True] = True


class ClientPackageCancelled(ClientDTO):
    """Only unconfirmed ownership was released."""

    cancelled: Literal[True] = True


class ClientPluginOperation(ClientDTO):
    """Look up an original management action without re-running mutable lookup."""

    found: bool
    operation_id: str
    epoch: str
    result: (
        ClientPluginApplied | ClientPackageAccepted | ClientPackageCancelled | None
    ) = None


class ClientPluginCatalogUpdated(ClientDTO):
    """Invalidate catalog from actual lifecycle commits, not raw plugin events."""

    epoch: str
    generation: int
    revision: str
