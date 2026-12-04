"""Fixed host reads bound to one captured memory-provider activation."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from hashlib import sha256
from typing import Any

from agent.plugin_host.kernel import PluginKernel
from client_api.contracts.memory import MEMORY_REQUEST_MODELS
from core.roles import RoleStore
from desktop_bridge.memory_projection import project_memory_read
from desktop_bridge.method_policy import MethodPolicy
from desktop_bridge.operation_context import PROCESS_EPOCH
from desktop_bridge.plugin_rpc.rpc import PluginRpcRegistry, RpcHandler
from shiori_sdk.core.memory import MEMORY_ENGINE
from shiori_sdk.rpc import PluginRpcError

MEMORY_READ_METHODS = frozenset(
    {
        "roles.memory.documents",
        "roles.memory.semantic.list",
        "roles.memory.semantic.detail",
    }
)


@dataclass(frozen=True)
class PreparedMemoryRead:
    """The exact policy and guarded operation captured before dispatcher admission."""

    policy: MethodPolicy
    execute: Callable[[], Awaitable[dict[str, Any]]]


@dataclass(frozen=True)
class _Provider:
    plugin_id: str
    revision: str
    kernel: PluginKernel
    registry: PluginRpcRegistry[MethodPolicy]


class MemoryReadAdapter:
    """Resolve only the three existing host reads of the actual MEMORY_ENGINE."""

    def __init__(
        self,
        kernel_provider: Callable[[], PluginKernel | None],
        registry_provider: Callable[[], PluginRpcRegistry[MethodPolicy] | None],
        generation_provider: Callable[[], int | str],
        role_store: RoleStore,
    ) -> None:
        self._kernel = kernel_provider
        self._registry = registry_provider
        self._generation = generation_provider
        self._roles = role_store

    def _resolve(self) -> tuple[dict[str, Any], _Provider | None]:
        kernel = self._kernel()
        if kernel is None:
            return self._status("disabled"), None
        candidates = [
            view
            for view in kernel.views()
            if "memory_engine" in view.record.manifest.provides
        ]
        active = [view for view in candidates if view.state == "ACTIVE"]
        if not active:
            failed = any(view.state != "DISABLED" for view in candidates)
            return (
                self._status(
                    "error" if failed else "disabled",
                    error="记忆服务未能启动" if failed else "",
                ),
                None,
            )
        if len(active) != 1 or kernel.kernel.get(MEMORY_ENGINE) is None:
            return self._status("error", error="记忆服务不可用"), None
        view = active[0]
        if not view.activation_token:
            return self._status("error", error="记忆服务激活状态不可用"), None
        revision = sha256(
            f"{PROCESS_EPOCH}\0{self._generation()}\0{view.plugin_id}\0{view.activation_token}".encode()
        ).hexdigest()
        registry = self._registry()
        if registry is None or any(
            registry.resolve(f"{view.plugin_id}.{method}") is None
            or registry.policy_for(f"{view.plugin_id}.{method}") is None
            for method in MEMORY_READ_METHODS
        ):
            return (
                self._status(
                    "unsupported",
                    view.plugin_id,
                    revision,
                    "记忆服务不支持宿主记忆查看",
                ),
                None,
            )
        provider = _Provider(view.plugin_id, revision, kernel, registry)
        return self._status("ready", view.plugin_id, revision), provider

    @staticmethod
    def _status(
        status: str,
        plugin_id: str | None = None,
        revision: str | None = None,
        error: str = "",
    ) -> dict[str, Any]:
        return {
            "plugin_id": plugin_id,
            "provider_revision": revision,
            "status": status,
            "error": error,
        }

    def provider(self) -> dict[str, Any]:
        """Report real provider availability without exposing private diagnostics."""
        return self._resolve()[0]

    def prepare(self, method: str, payload: dict[str, Any]) -> PreparedMemoryRead:
        """Capture the actual handler and its policy; no dispatcher is called here."""
        if method not in MEMORY_READ_METHODS:
            raise ValueError("不支持的记忆读取方法")
        request = (
            MEMORY_REQUEST_MODELS[method]
            .model_validate(payload)
            .model_dump(exclude_unset=True)
        )
        role_id = request["role_id"]
        self._require_role(role_id)
        status, provider = self._resolve()
        if provider is None:
            raise PluginRpcError(
                "memory_unavailable", status["error"] or "记忆服务未启用"
            )
        if request.pop("provider_revision") != provider.revision:
            raise PluginRpcError(
                "memory_provider_changed", "记忆服务已变更，请重新读取"
            )
        full_name = f"{provider.plugin_id}.{method}"
        resolved = provider.registry.resolve(full_name)
        policy = provider.registry.policy_for(full_name)
        assert resolved is not None and policy is not None
        owner, handler = resolved
        if owner != provider.plugin_id:
            raise PluginRpcError("memory_unavailable", "记忆读取不属于当前服务")

        async def execute() -> dict[str, Any]:
            self._require_current(provider, full_name, handler, policy, role_id)
            # RpcCapability registered this callable through PluginCallGate.guard;
            # keep that gate and the captured scheduling policy intact.
            result = await handler(dict(request))
            self._require_current(provider, full_name, handler, policy, role_id)
            return project_memory_read(method, result, request, provider.revision)

        return PreparedMemoryRead(policy, execute)

    def _require_role(self, role_id: str) -> None:
        if self._roles.get_role(role_id) is None:
            raise ValueError("角色不存在")

    def _require_current(
        self,
        captured: _Provider,
        full_name: str,
        handler: RpcHandler,
        policy: MethodPolicy,
        role_id: str,
    ) -> None:
        self._require_role(role_id)
        _, current = self._resolve()
        if (
            current is None
            or current.revision != captured.revision
            or current.kernel is not captured.kernel
            or current.registry is not captured.registry
            or current.registry.resolve(full_name) != (captured.plugin_id, handler)
            or current.registry.policy_for(full_name) != policy
        ):
            raise PluginRpcError(
                "memory_provider_changed", "记忆服务已变更，请重新读取"
            )
