"""Typed shared task and account operations, retaining host ownership identities."""

from typing import Annotated, Literal
from pydantic import Field, model_validator
from pydantic.json_schema import SkipJsonSchema
from .base import ClientDTO
from .resources import ClientResource

Text = Annotated[str, Field(min_length=1, pattern=r"\S")]


class DomainRoleRequest(ClientDTO):
    """An existing persisted role."""

    role_id: Text


class ClientSubagentRef(ClientDTO):
    """The exact original manager generation and job start."""

    kind: Literal["subagent"]
    epoch: str
    generation: str
    id: str
    started_at: str


class ClientMaintenanceRef(ClientDTO):
    """An actual optimizer provider and run, shared across retained generations."""

    kind: Literal["memory_maintenance"]
    epoch: str
    provider_id: str
    run_id: str
    started_at: str


class ClientRoleTask(ClientDTO):
    """A live host task, never a scheduled plugin job or task-history record."""

    id: str
    role_id: str
    kind: Literal["subagent", "memory_maintenance"]
    status: str
    label: str
    detail: str
    created_at: str
    cancellable: bool
    task_ref: ClientSubagentRef | ClientMaintenanceRef


class ClientTasksResult(ClientDTO):
    """Current tasks across all retained runtime generations."""

    tasks: list[ClientRoleTask]


class TaskCancelRequest(DomainRoleRequest):
    """Cancel only the originally selected subagent."""

    task_ref: ClientSubagentRef


class ClientTaskCancelResult(ClientTasksResult):
    """Acceptance does not claim asynchronous cleanup has completed."""

    status: Literal["cancellation_requested", "no_longer_running"]
    task_ref: ClientSubagentRef


class ClientAccountRules(ClientDTO):
    """Persisted plugin-validated response and tool permissions."""

    private_enabled: bool
    group_enabled: bool
    blocked_sender_ids: list[str]
    allow_full_tools: bool = False


class ClientAccountRulesPatch(ClientDTO):
    """Only edited fields; false and empty lists are meaningful values."""

    private_enabled: bool | SkipJsonSchema[None] = None
    group_enabled: bool | SkipJsonSchema[None] = None
    blocked_sender_ids: list[Text] | SkipJsonSchema[None] = None
    allow_full_tools: bool | SkipJsonSchema[None] = None

    @model_validator(mode="after")
    def supplied_fields(self):
        """Reject an empty patch and explicit nulls."""
        if not self.model_fields_set or any(
            getattr(self, key) is None for key in self.model_fields_set
        ):
            raise ValueError("规则修改不能为空或包含 null")
        return self


class ClientAccount(ClientDTO):
    """Complete non-secret SDK account snapshot and incarnation guard."""

    id: str
    account_version: str
    plugin_id: str
    platform: str
    platform_account_id: str
    config_ref: str
    display_name: str
    avatar_url: str
    role_id: str
    runtime_active: bool
    connection: Literal[
        "unknown", "connecting", "online", "offline", "login_required", "error"
    ]
    capabilities: list[str]
    error: str
    response_rules: ClientAccountRules


class ClientAccountsResult(ClientDTO):
    """Accounts currently registered for one role."""

    accounts: list[ClientAccount]


class AccountRequest(DomainRoleRequest):
    """Address an account in its owning role."""

    account_id: Text


class AccountMutationRequest(AccountRequest):
    """Reject stale details after delete/re-registration."""

    account_version: Text


class AccountRulesRequest(AccountMutationRequest):
    """Merge edited fields inside the registry persistence lock."""

    patch: ClientAccountRulesPatch


class ClientAccountResult(ClientDTO):
    """Authoritative published account after a read or persistence."""

    account: ClientAccount


class ClientAccountDeleted(ClientDTO):
    """The completed deletion's submitted incarnation."""

    account_id: str
    account_version: str


class ClientIdentity(ClientDTO):
    """A platform binding, independent of paired client devices."""

    id: str
    plugin_id: str
    user_id: str
    scope: Literal["platform", "account"]
    account_id: str
    account_label: str = ""
    bound_at: str
    avatar_abs: str | None
    avatar_resource: ClientResource | None


class ClientIdentitiesResult(ClientDTO):
    """Current bound platform identities."""

    identities: list[ClientIdentity]


class IdentityRequest(ClientDTO):
    """Select one binding; unbinding never revokes a device."""

    identity_id: Text


class ClientIdentityUnbound(ClientDTO):
    """The successfully removed identity."""

    identity_id: str


class ClientPairingCreated(ClientDTO):
    """Secret code returned only to its creator; held in page memory."""

    pairing_id: str
    code: str
    expires_at: str


class ClientPairingUpdated(ClientDTO):
    """Safe pending-code lifecycle; never contains the pairing secret."""

    pairing_id: str
    status: Literal["created", "consumed", "expired"]
    expires_at: str


class ClientAccountsUpdated(ClientDTO):
    """Invalidates published account state after a real owner change."""

    account_id: str


class ClientIdentitiesUpdated(ClientDTO):
    """Bindings or known chats changed; recompute dependent user flags."""


class ClientTasksUpdated(DomainRoleRequest):
    """A real subagent lifecycle invalidates this role's live task read."""


DOMAIN_REQUEST_MODELS = {
    "roles.tasks.list": DomainRoleRequest,
    "roles.tasks.cancel": TaskCancelRequest,
    "accounts.list": DomainRoleRequest,
    "accounts.get": AccountRequest,
    "accounts.rules.set": AccountRulesRequest,
    "accounts.delete": AccountMutationRequest,
    "identities.list": ClientDTO,
    "identities.pairing.create": ClientDTO,
    "identities.unbind": IdentityRequest,
}
DOMAIN_RESPONSE_MODELS = {
    "roles.tasks.list": ClientTasksResult,
    "roles.tasks.cancel": ClientTaskCancelResult,
    "accounts.list": ClientAccountsResult,
    "accounts.get": ClientAccountResult,
    "accounts.rules.set": ClientAccountResult,
    "accounts.delete": ClientAccountDeleted,
    "identities.list": ClientIdentitiesResult,
    "identities.pairing.create": ClientPairingCreated,
    "identities.unbind": ClientIdentityUnbound,
}
DOMAIN_EVENT_MODELS = {
    "roles.tasks.updated": ClientTasksUpdated,
    "accounts.updated": ClientAccountsUpdated,
    "identities.updated": ClientIdentitiesUpdated,
    "identities.pairing.updated": ClientPairingUpdated,
}
