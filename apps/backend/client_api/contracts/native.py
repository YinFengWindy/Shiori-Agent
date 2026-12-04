"""Private parent-only bootstrap and fixed native frames; never ordinary business RPC."""

import json
from typing import Annotated, Literal
from pydantic import Field, TypeAdapter
from .base import ClientDTO
from .instance_common import InstanceIdentity
from .instance import HostCapability, ClientHostOutcome, ClientHostUpdateSnapshot
from .diagnostics import NativeDiagnosticResult

NATIVE_PROTOCOL_VERSION = 1
NATIVE_FRAME_LIMIT = 256 * 1024
NATIVE_COMMAND_LIMIT = 16 * 1024
NATIVE_STATUS_LIMIT = 32 * 1024
NATIVE_DIAGNOSTIC_LIMIT = 192 * 1024
NATIVE_PENDING_LIMIT = 4
NATIVE_QUEUE_LIMIT = 8
NATIVE_MEMO_LIMIT = 64


class NativeBootstrap(ClientDTO):
    """Private stdout capability, separate from the ordinary loopback token."""

    protocol: Literal[1]
    capability: InstanceIdentity
    expected_host_epoch: InstanceIdentity


class NativeHostDescriptor(ClientDTO):
    """Actual initialized main owners, supplied only by the authenticated parent."""

    platform: Literal["win32"]
    version: str | None
    capabilities: list[HostCapability]


class NativeAuthentication(ClientDTO):
    """Increasing registration sequence replaces only an older parent connection."""

    protocol: Literal[1]
    capability: InstanceIdentity
    host_epoch: InstanceIdentity
    registration_seq: Annotated[int, Field(ge=1, le=9007199254740991)]
    descriptor: NativeHostDescriptor


class NativeReady(ClientDTO):
    """Server-created native identity stays outside the public connection identity."""

    protocol: Literal[1]
    host_ref: InstanceIdentity
    host_epoch: InstanceIdentity
    lease_id: InstanceIdentity
    registration_seq: Annotated[int, Field(ge=1, le=9007199254740991)]


class NativeIdentity(ClientDTO):
    """Every frame must match the current attributed connection and application lifetime."""

    protocol: Literal[1]
    backend_epoch: InstanceIdentity
    connection_id: InstanceIdentity
    lease_id: InstanceIdentity
    host_ref: InstanceIdentity
    host_epoch: InstanceIdentity


class NativeEmptyParams(ClientDTO):
    """No arbitrary path, method, URL or IPC payload is accepted."""


class NativeInstallParams(ClientDTO):
    """Install exactly the downloaded version shown by the confirming client."""

    expected_version: InstanceIdentity


class NativeOperationParams(ClientDTO):
    """Scope is injected by the authenticated backend, never a public JSON claim."""

    caller_scope: InstanceIdentity
    operation_id: InstanceIdentity


class NativeRequestIdentity(NativeIdentity):
    """Correlate only with a pending native request, never ordinary RPC futures."""

    type: Literal["native.request"]
    request_id: InstanceIdentity


class NativeMutationIdentity(NativeRequestIdentity):
    """Original immutable operation fingerprint survives backend reconnects."""

    caller_scope: InstanceIdentity
    operation_id: InstanceIdentity
    fingerprint: Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]


class NativeStatusRequest(NativeRequestIdentity):
    """Read actual native status."""

    action: Literal["host.status"]
    params: NativeEmptyParams


class NativeCheckRequest(NativeMutationIdentity):
    """The real updater owns singleflight checking and optional automatic download."""

    action: Literal["update.check"]
    params: NativeEmptyParams


class NativeInstallRequest(NativeMutationIdentity):
    """Accepted main work calls the existing updater lifecycle."""

    action: Literal["update.install"]
    params: NativeInstallParams


class NativeRestartRequest(NativeMutationIdentity):
    """Accepted main work restarts the original Python child."""

    action: Literal["backend.restart"]
    params: NativeEmptyParams


class NativeRelaunchRequest(NativeMutationIdentity):
    """Accepted main work uses the existing complete application exit path."""

    action: Literal["application.relaunch"]
    params: NativeEmptyParams


class NativeCollectRequest(NativeRequestIdentity):
    """Only the fixed safe main collector can supply diagnostics."""

    action: Literal["diagnostics.collect"]
    params: NativeEmptyParams


class NativeOperationRequest(NativeRequestIdentity):
    """Read the existing main memo without replaying its action."""

    action: Literal["operation.read"]
    params: NativeOperationParams


NativeRequest = (
    NativeStatusRequest
    | NativeCheckRequest
    | NativeInstallRequest
    | NativeRestartRequest
    | NativeRelaunchRequest
    | NativeCollectRequest
    | NativeOperationRequest
)


class NativeReplyIdentity(NativeIdentity):
    """A reply echoes the exact pending native correlation tuple."""

    type: Literal["native.reply"]
    request_id: InstanceIdentity


class NativeStatusReply(NativeReplyIdentity):
    """Status comes from the registered real main owners."""

    action: Literal["host.status"]
    result: ClientHostUpdateSnapshot


class NativeCheckReply(NativeReplyIdentity):
    """Check result echoes its accepted operation identity."""

    action: Literal["update.check"]
    caller_scope: InstanceIdentity
    operation_id: InstanceIdentity
    fingerprint: str
    result: ClientHostUpdateSnapshot


class NativeActionReply(NativeReplyIdentity):
    """One accepted destructive action, never a claim that the new app has started."""

    action: Literal["update.install", "backend.restart", "application.relaunch"]
    caller_scope: InstanceIdentity
    operation_id: InstanceIdentity
    fingerprint: str
    result: ClientHostOutcome


class NativeCollectReply(NativeReplyIdentity):
    """Bounded fixed diagnostic fragment without a path grant."""

    action: Literal["diagnostics.collect"]
    result: NativeDiagnosticResult


class NativeOperationReply(NativeReplyIdentity):
    """A missing/old operation remains unknown."""

    action: Literal["operation.read"]
    caller_scope: InstanceIdentity
    operation_id: InstanceIdentity
    result: ClientHostOutcome


class NativeFailureReply(NativeReplyIdentity):
    """Fixed safe failure codes; validation never returns raw native exceptions."""

    action: Literal[
        "host.status",
        "update.check",
        "update.install",
        "backend.restart",
        "application.relaunch",
        "diagnostics.collect",
        "operation.read",
    ]
    caller_scope: InstanceIdentity | None = None
    operation_id: InstanceIdentity | None = None
    fingerprint: str | None = None
    error_code: Literal[
        "host_unavailable",
        "host_changed",
        "version_changed",
        "operation_conflict",
        "host_busy",
        "host_action_failed",
    ]


class NativeState(NativeIdentity):
    """Only safe status/update state may be pushed by the current native lease."""

    type: Literal["native.state"]
    snapshot: ClientHostUpdateSnapshot


NativeReply = (
    NativeStatusReply
    | NativeCheckReply
    | NativeActionReply
    | NativeCollectReply
    | NativeOperationReply
    | NativeFailureReply
)
NativeIncomingFrame = NativeReply | NativeState


def parse_native_frame(value: object) -> NativeIncomingFrame:
    """Validate before ordinary dispatch/logging and enforce per-union byte budgets."""
    size = len(
        json.dumps(
            value, ensure_ascii=False, separators=(",", ":"), allow_nan=False
        ).encode()
    )
    if size > NATIVE_FRAME_LIMIT:
        raise ValueError("Native frame too large")
    result = TypeAdapter(NativeIncomingFrame).validate_python(value, strict=True)
    if isinstance(result, NativeCollectReply):
        if len(result.result.model_dump_json().encode()) > NATIVE_DIAGNOSTIC_LIMIT:
            raise ValueError("Native diagnostics too large")
    elif size > NATIVE_STATUS_LIMIT:
        raise ValueError("Native status too large")
    return result
