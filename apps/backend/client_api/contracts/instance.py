"""Connected backend identity and narrowly targeted Windows parent actions."""

from typing import Annotated, Literal
from pydantic import Field, model_validator
from .base import ClientDTO
from .instance_common import InstanceIdentity, InstanceOperationRequest

HostCapability = Literal[
    "update.check",
    "update.install",
    "backend.restart",
    "application.relaunch",
    "diagnostics.collect",
]
HostAction = Literal["backend.restart", "application.relaunch", "update.install"]
UpdatePhase = Literal[
    "unsupported",
    "idle",
    "checking",
    "current",
    "unavailable",
    "downloading",
    "downloaded",
    "installing",
    "error",
]


class ClientBackendBuild(ClientDTO):
    """Actual backend distribution metadata, absent when not packaged."""

    version: str | None
    build_id: str | None


class ClientConnectionOwner(ClientDTO):
    """Attributed by the authenticated server transport."""

    authority: Literal["local_owner", "paired_owner", "internal"]
    device_id: str | None


class ClientHostSummary(ClientDTO):
    """Only a live registered Windows parent declares its actual capabilities."""

    host_ref: str
    host_epoch: str
    platform: Literal["win32"]
    version: str | None
    capabilities: list[HostCapability]
    available: bool


class ClientInstanceInfo(ClientDTO):
    """Current client, backend and Windows parent versions are different facts."""

    instance_id: str
    epoch: str
    generation: int
    client_api_version: int
    backend: ClientBackendBuild
    connection: ClientConnectionOwner
    host: ClientHostSummary | None


class HostTarget(ClientDTO):
    """The exact registered application lifetime, not a renderer session UUID."""

    host_ref: InstanceIdentity
    expected_host_epoch: InstanceIdentity


class HostOperationRequest(HostTarget, InstanceOperationRequest):
    """A caller-scoped main-lifetime attempt on the current backend connection."""


class HostOperationLookup(HostTarget):
    """Recovery may cross backend epochs but never crosses the host application epoch."""

    operation_id: InstanceIdentity


class ClientHostUpdateSnapshot(ClientDTO):
    """Safe actual updater state, without engine errors, URLs or stderr."""

    host_epoch: str
    revision: Annotated[int, Field(ge=0)]
    current_version: str | None
    latest_version: str | None
    phase: UpdatePhase
    progress: Annotated[float, Field(ge=0, le=100)]
    error_code: (
        Literal[
            "update_check_failed", "update_download_failed", "update_install_failed"
        ]
        | None
    )
    error_phase: Literal["checking", "downloading", "installing"] | None


class ClientActivityItem(ClientDTO):
    """A safe item from an actual work owner, never prompt or tool contents."""

    kind: Literal[
        "turn",
        "queued_input",
        "role_work",
        "subagent",
        "optimizer",
        "markdown",
        "listening",
        "transaction",
        "pending_package",
    ]
    identity: str
    role_id: str | None
    state: Literal["queued", "running", "finishing", "pending"]
    count: Annotated[int, Field(ge=1)] = 1


class ClientActivitySnapshot(ClientDTO):
    """Read-only observed activity; no promise that admission has been closed."""

    revision: str
    items: list[ClientActivityItem]


class HostPrepareRequest(HostOperationRequest):
    """Bind a displayed summary to this original action and version."""

    action: HostAction
    expected_version: InstanceIdentity | None = None

    @model_validator(mode="after")
    def version_matches_action(self):
        """Only update installation accepts and requires an exact downloaded version."""
        if (self.action == "update.install") != (self.expected_version is not None):
            raise ValueError("更新安装必须明确版本，其他操作不能指定版本")
        return self


class ClientHostConfirmation(ClientDTO):
    """Confirmation is a signed observation, not a reservation or permission to replay."""

    confirmation_ref: str
    activity_revision: str
    activity: ClientActivitySnapshot
    graceful_stop_ms: Literal[5000] = 5000
    forced_stop_ms: Literal[2000] = 2000


class HostExecuteRequest(HostOperationRequest):
    """Approval explicitly covers work active now and work starting during handoff."""

    confirmation_ref: InstanceIdentity
    activity_revision: InstanceIdentity
    approval: Literal["current_and_handoff"]


class HostInstallRequest(HostExecuteRequest):
    """Install precisely the version confirmed by the user."""

    expected_version: InstanceIdentity


class ClientHostOutcome(ClientDTO):
    """Acceptance and handoff do not claim installation or restart completion."""

    operation_id: str
    outcome: Literal["rejected", "accepted", "handed_off", "unknown"]
    error_code: (
        Literal[
            "host_unavailable",
            "host_changed",
            "version_changed",
            "confirmation_required",
            "operation_conflict",
            "host_busy",
            "host_action_failed",
        ]
        | None
    ) = None
    refreshed_confirmation: ClientHostConfirmation | None = None


class ClientHostStatus(ClientDTO):
    """A verified current main snapshot or explicit unavailability."""

    available: bool
    host_ref: str
    host_epoch: str
    update: ClientHostUpdateSnapshot | None


class ClientHostUpdated(ClientDTO):
    """Invalidate the main snapshot without forwarding native frames."""

    host_ref: str
    host_epoch: str
    revision: int
