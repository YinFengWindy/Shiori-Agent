"""Allowlisted diagnostics and balanced main-only resource borrowing."""

from typing import Annotated, Literal
from pydantic import Field, model_validator, field_validator
import json
from .base import ClientDTO
from .instance_common import InstanceIdentity, InstanceOperationRequest
from .resources import ClientResource, ClientLocalResource

ResourceLeaseId = Annotated[
    str,
    Field(
        max_length=53,
        pattern=r"^[1-9][0-9]{0,15}:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
    ),
]


def check_resource_lease_id(value: str) -> str:
    """Main sequence fits a JS safe integer; opaque random suffix prevents aliasing."""
    if int(value.split(":", 1)[0]) > 9007199254740991:
        raise ValueError("资源租约序号无效")
    return value


class DiagnosticExportRequest(InstanceOperationRequest):
    """Explicit collection creates one immutable scope-owned report."""

    include_host: bool


class DiagnosticReleaseRequest(ClientDTO):
    """Release only this caller's report, respecting active borrowers."""

    export_id: InstanceIdentity
    expected_epoch: InstanceIdentity


class ClientDiagnosticExport(ClientDTO):
    """Retry saving this exact resource until expiry; collection is a separate action."""

    export_id: str
    epoch: str
    created_at: str
    expires_at: str
    truncated: bool
    resource: ClientResource
    host_status: Literal["included", "unavailable", "omitted"]


class ClientDiagnosticReleased(ClientDTO):
    """New borrowing is withdrawn; an existing copy releases its own lease."""

    released: Literal[True] = True


class ClientDiagnosticOperation(ClientDTO):
    """Read an original completed collection; absence never starts another report."""

    found: bool
    operation_id: str
    epoch: str
    result: ClientDiagnosticExport | None = None


class DiagnosticRow(ClientDTO):
    """Only fixed collector facts; never arbitrary logs, paths or user data."""

    component: Literal["backend", "transport", "runtime", "plugins", "host", "updater"]
    code: Annotated[str, Field(min_length=1, max_length=128, pattern=r"^[a-z0-9_.-]+$")]
    value: str | int | bool | None

    @model_validator(mode="after")
    def bounded(self):
        """Bound each complete row before it enters a report."""
        if (
            len(
                json.dumps(
                    self.model_dump(), ensure_ascii=False, separators=(",", ":")
                ).encode()
            )
            > 1024
        ):
            raise ValueError("诊断条目过大")
        return self


class NativeDiagnosticResult(ClientDTO):
    """A bounded main fragment, not a native file path or raw log."""

    rows: Annotated[list[DiagnosticRow], Field(max_length=128)]
    truncated: bool


class ResourceBorrowLocalRequest(ClientDTO):
    """Main-only borrow after destination selection, held throughout the actual copy."""

    ref: Annotated[str, Field(min_length=1, max_length=4096)]
    expected_epoch: InstanceIdentity
    lease_id: ResourceLeaseId
    _lease = field_validator("lease_id")(check_resource_lease_id)


class ResourceReleaseLocalRequest(ClientDTO):
    """Release one exact opaque copy lease even after normal export expiry."""

    lease_id: ResourceLeaseId
    expected_epoch: InstanceIdentity
    _lease = field_validator("lease_id")(check_resource_lease_id)


class ClientLocalBorrow(ClientDTO):
    """Only the main adapter receives the path and owns its matching release."""

    lease_id: ResourceLeaseId
    resource: ClientLocalResource


class ClientLocalBorrowReleased(ClientDTO):
    """The matching main-owned copy lease has been released."""

    released: Literal[True] = True
