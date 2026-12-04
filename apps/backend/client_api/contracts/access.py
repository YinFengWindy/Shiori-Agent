"""Public controls over the process-owned remote access registry."""

from typing import Literal
from pydantic import model_validator
from pydantic.json_schema import SkipJsonSchema
from .base import ClientDTO
from .instance_common import InstanceIdentity, InstanceOperationRequest


class ClientDevice(ClientDTO):
    """A durable grant identity and transient online observation, never its credential."""

    id: str
    name: str
    platform: str
    created_at: str
    last_seen_at: str
    expires_at: str
    online: bool


class ClientRemoteStatus(ClientDTO):
    """Current state of the connected backend's single listener and owner devices."""

    epoch: str
    revision: str
    instance_id: str
    enabled: bool
    public_origin: str
    port: int
    local_url: str
    listener_state: Literal["disabled", "starting", "listening", "error"]
    error: str | None
    current_device_id: str | None
    devices: list[ClientDevice]


class RemoteConfigurationPatch(ClientDTO):
    """Only changed fields, merged inside the original access lock."""

    enabled: bool | SkipJsonSchema[None] = None
    public_origin: str | SkipJsonSchema[None] = None
    port: int | SkipJsonSchema[None] = None

    @model_validator(mode="after")
    def supplied(self):
        """An empty change or explicit null does not describe an access edit."""
        if not self.model_fields_set or any(
            getattr(self, key) is None for key in self.model_fields_set
        ):
            raise ValueError("接入修改不能为空或包含 null")
        return self


class RemoteConfigureRequest(InstanceOperationRequest):
    """An exact original changed-field attempt against a shown access revision."""

    expected_revision: InstanceIdentity
    patch: RemoteConfigurationPatch


class RemoteRevokeRequest(InstanceOperationRequest):
    """Self identity is derived by the server, never supplied by the request."""

    device_id: InstanceIdentity


class ClientRemoteApplied(ClientDTO):
    """Persistence is separate from subsequent listener startup or lost delivery."""

    operation_id: str
    epoch: str
    revision: str
    applied: Literal[True] = True
    listener_state: Literal["disabled", "starting", "listening", "error"]
    error: str | None = None
    device_id: str | None = None


class ClientRemoteOperation(ClientDTO):
    """A missing receipt is unknown; pairing secrets are never replayed here."""

    found: bool
    operation_id: str
    epoch: str
    result: ClientRemoteApplied | None = None


class ClientRemotePairing(ClientDTO):
    """A single five-minute ticket held only in the creator's page memory."""

    pairing_id: str
    pairing_url: str
    qr_data_url: str
    expires_at: str


class RemoteCheckRequest(ClientDTO):
    """Only the saved origin at this revision can be probed."""

    expected_epoch: InstanceIdentity
    expected_revision: InstanceIdentity
    attempt_id: InstanceIdentity


class ClientRemoteCheck(ClientDTO):
    """A probe result belongs to this revision and caller's read attempt."""

    epoch: str
    revision: str
    attempt_id: str
    ok: bool
    message: str
    checked_at: str


class ClientRemoteUpdated(ClientDTO):
    """Safe invalidation without origin credentials, grants or configuration values."""

    epoch: str
    revision: str
    reason: Literal["configuration", "devices", "listener"]


class ClientRemotePairingUpdated(ClientDTO):
    """Ticket lifecycle without its URL, QR or secret."""

    pairing_id: str
    status: Literal["created", "consumed", "expired"]
    expires_at: str
