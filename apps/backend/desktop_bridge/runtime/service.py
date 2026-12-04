"""A stable bridge endpoint routing work to leased runtime generations."""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from functools import partial
from pathlib import Path
from typing import TYPE_CHECKING

from bootstrap.app import AppRuntime
from bootstrap.runtime.generations import RuntimeLease
from core.common.cleanup import run_cleanup_steps
from core.roles import RoleStore
from core.common.runtime_scope import bind_runtime
from core.common.task_collector import TaskCollector
from desktop_bridge.method_policy import (
    Handler,
    MethodPolicy,
    OwnerRouting,
    resolve_plugin_method_policy,
)
from shiori_sdk.bridge import BridgeError, BridgeResponse
from desktop_bridge.runtime.apply import RuntimeApplyError, RuntimeSettingsApplication
from desktop_bridge.runtime.desktop_presence import report_desktop_presence
from desktop_bridge.runtime.factory import build_desktop_service
from desktop_bridge.runtime.plugin_config import RuntimePluginConfig
from desktop_bridge.runtime.plugin_config_public import (
    PublicPluginConfig,
    safe_config_failure,
)
from desktop_bridge.runtime.plugin_management import RuntimePluginManagement
from desktop_bridge.runtime.plugin_public import safe_plugin_failure
from desktop_bridge.runtime.role_tasks import RuntimeRoleTasks
from desktop_bridge.runtime.settings_form import settings_form_write
from desktop_bridge.runtime.settings_requests import handle_settings_request
from desktop_bridge.operation_context import PROCESS_EPOCH
from desktop_bridge.context_projection import all_contexts_invalidated
from desktop_bridge.service import DesktopBridgeService

if TYPE_CHECKING:
    from desktop_bridge.plugin_rpc.rpc import PluginRpcRegistry

logger = logging.getLogger(__name__)


@dataclass
class _ServiceGeneration:
    service: DesktopBridgeService
    lease: RuntimeLease
    publication_pending: bool = False
    requests: int = 0
    idle: asyncio.Event = field(default_factory=asyncio.Event)
    # Set once this generation's service close and lease release have started.
    closing: asyncio.Task[None] | None = None


class ReloadableDesktopService:
    """Keeps bridge identity and cancellation ownership stable across settings saves."""

    def __init__(self, app: AppRuntime, config_path: Path, roles: RoleStore) -> None:
        self.app = app
        self.roles = roles
        self.settings = RuntimeSettingsApplication(
            app, config_path, roles, on_plugins_reloaded=self._plugins_reloaded
        )
        self.role_tasks = RuntimeRoleTasks(app, roles)
        self.plugin_config = RuntimePluginConfig(app, self.settings)
        self.plugin_management = RuntimePluginManagement(app, self.settings)
        self.public_plugin_config = PublicPluginConfig(
            self.plugin_config, self.plugin_management.catalog
        )
        lease = app.pin()
        self._current = _ServiceGeneration(
            build_desktop_service(lease.core, roles), lease
        )
        self._entries = [self._current]
        self._listeners: dict = {}
        self._retirements = TaskCollector("Desktop runtime retirement")
        # Owns delivery independently of request cancellation. Settings waits
        # for the returned publication task before reporting the outcome.
        self._reload_events = TaskCollector("Plugin reload notification")

    @property
    def has_event_listeners(self) -> bool:
        """Reports whether the persistent desktop transport is connected."""
        return bool(self._listeners)

    def add_event_listener(self, listener, *, plugin_events: bool = True) -> None:
        """Connects the same transport to current and draining generations."""
        self._listeners[listener] = plugin_events
        for entry in self._entries:
            entry.service.add_event_listener(listener, plugin_events=plugin_events)

    def remove_event_listener(self, listener) -> None:
        """Detaches a transport without affecting any running task."""
        self._listeners.pop(listener, None)
        for entry in self._entries:
            entry.service.remove_event_listener(listener)

    def release_plugin_context(self, *, owner: str, generation: str) -> None:
        """Withdraw exactly one owner from current or still-draining services."""
        for entry in self._entries:
            entry.service.release_plugin_context(owner=owner, generation=generation)

    async def publish_event(self, payload) -> None:
        """Publishes host events through the currently connected transport."""
        await self._current.service.publish_event(payload)

    def start_background_tasks(self) -> None:
        """Starts initial bridge maintenance once the stream is ready."""
        self._current.service.start_background_tasks()

    def status(self):
        """Returns the committed configuration and capability state in one snapshot."""
        resolver = self._current.service.model_resolver
        config = self.app.config
        return {
            "generation": self.app.generation,
            "config_toml": self.settings.config_text,
            "models_registered": bool(config.model_registrations),
            "roles": {
                role.id: (
                    resolver.availability(role.id) if resolver else {"available": False}
                )
                for role in self.roles.list_roles()
            },
        }

    async def execute_memory_read(self, prepared):
        """Run the captured guarded RPC with the actual retained execution context."""
        if not prepared.policy.admission_exempt and not self.app.accepting_work:
            raise ValueError("memory provider unavailable during reload")
        lease = self.app.pin()
        async with lease:
            with bind_runtime(lease):
                return await prepared.execute()

    def client_conversations(self):
        """Resource ownership is always checked against the published generation."""
        return self._current.service.client_conversations()

    def client_session_store(self):
        """Resolve resources against the currently published generation."""
        return self._current.service.client_session_store()

    def invalidate_client_scope(self, scope: str) -> None:
        """Withdraw applicant previews from every still-retained generation."""
        for entry in self._entries:
            entry.service.invalidate_client_scope(scope)

    def resolve_client_card_resource(self, owner, scope):
        """Resolve only card snapshots owned by the current service generation."""
        return self._current.service.resolve_client_card_resource(owner, scope)

    def borrow_client_card_resource(self, owner, scope):
        """Return the exact original resource owner's balanced release closure."""
        return self._current.service.borrow_client_card_resource(owner, scope)

    async def handle(self, request, *, emit_event):
        """Pins ordinary requests and applies settings without replacing the endpoint."""
        method = str(request.get("method") or "")
        request_id = str(request.get("id") or "bridge-request")
        payload = request.get("payload") or {}
        if not isinstance(payload, dict):
            return BridgeResponse(
                request_id,
                "response",
                method,
                error=BridgeError("invalid_request", "payload 必须是对象"),
            )
        policy = self.resolve_method_policy(method)
        if policy.handler is Handler.SETTINGS:

            async def compute_settings_result():
                if method.startswith("settings.") or method.startswith("models."):
                    return await handle_settings_request(
                        self, method, payload, request_id
                    )
                result = (
                    self.status()
                    if method == "runtime.status"
                    else await self.settings.apply(
                        payload,
                        prepare_service=self._prepare,
                        publish_service=self._publish,
                        derive=settings_form_write(payload),
                    )
                )
                if method == "runtime.apply":
                    await self._notify_applied(request_id, result)
                return result

            return await self._respond_or_apply_error(
                request_id, method, compute_settings_result
            )
        if policy.handler is Handler.PLUGIN_CONFIG:

            async def compute_plugin_config_result():
                if method == "plugin.config.get":
                    return self.plugin_config.get(payload)
                if method == "plugin.config.read":
                    return self.public_plugin_config.read(payload["candidate_ref"])
                if method == "plugin.config.operation":
                    return self.public_plugin_config.operation(
                        payload["operation_id"], payload["expected_epoch"]
                    )
                write = {
                    "plugin.config.set": self.plugin_config.set,
                    "plugin.config.patchLocal": self.plugin_config.patch_local,
                    "plugin.config.patch": self.public_plugin_config.patch,
                }[method]
                result = await write(
                    payload,
                    prepare_service=self._prepare,
                    publish_service=self._publish,
                )
                await self._announce_plugin_write(request_id, result)
                notice = self.public_plugin_config.invalidation(
                    candidate_ref=payload.get("candidate_ref"),
                    plugin_id=payload.get("plugin_id"),
                )
                if notice is not None:
                    await self.publish_event(
                        {
                            "id": request_id,
                            "type": "event",
                            "method": "plugin.config.updated",
                            "payload": notice,
                        }
                    )
                return result

            return await self._respond_or_apply_error(
                request_id, method, compute_plugin_config_result
            )
        if policy.handler is Handler.PLUGIN_MANAGEMENT:

            async def compute_plugin_management_result():
                if method in {
                    "plugins.catalog",
                    "plugins.operation",
                    "plugins.enable",
                    "plugins.trust.confirm",
                } or method.startswith("plugins.packages."):
                    try:
                        result = await self.plugin_management.public.handle(
                            method,
                            payload,
                            prepare_service=self._prepare,
                            publish_service=self._publish,
                        )
                        if (
                            method in {"plugins.enable", "plugins.trust.confirm"}
                            or method == "plugins.packages.uninstall"
                        ):
                            await self._announce_plugin_write(
                                request_id,
                                {**result, "generation": self.app.generation},
                            )
                        return result
                    finally:
                        if method not in {
                            "plugins.catalog",
                            "plugins.operation",
                            "plugins.packages.describe",
                        }:
                            await self._notify_catalog(request_id)
                if method == "plugins.list":
                    return self.plugin_management.list(payload)
                if method == "memory.provider":
                    return self.plugin_management.memory_provider(payload)
                if method == "channels.list":
                    return self.plugin_management.channels.list(payload)
                if method == "plugins.trust":
                    result = await self.plugin_management.trust.confirm(
                        payload,
                        prepare_service=self._prepare,
                        publish_service=self._publish,
                    )
                    await self._announce_plugin_write(request_id, result)
                    await self._notify_catalog(request_id)
                    return result
                if (
                    method.startswith("plugins.install.")
                    or method == "plugins.uninstall"
                ):
                    result = await self.plugin_management.packages.handle(
                        method,
                        payload,
                        prepare_service=self._prepare,
                        publish_service=self._publish,
                    )
                    # A disable in the uninstall transaction that swapped the
                    # generation retires renderer/background/surface resources
                    # here; an in-generation one announced `plugins.reloaded`.
                    await self._notify_applied(
                        request_id, {**result, "generation": self.app.generation}
                    )
                    await self._notify_catalog(request_id)
                    return result
                if method == "plugins.activation.report":
                    result = await self.plugin_management.report_activation(payload)
                    if result["changed"]:
                        await self._notify_catalog(request_id)
                        await self.publish_event(
                            {
                                "id": request_id,
                                "type": "event",
                                "method": "memory.provider.updated",
                                "payload": {},
                            }
                        )
                        await self.publish_event(
                            {
                                "id": request_id,
                                "type": "event",
                                "method": "chat.context.updated",
                                "payload": all_contexts_invalidated(),
                            }
                        )
                        # Renderer readiness changes the roster, not the runtime
                        # generation. Refresh contributions without invalidating
                        # unrelated communication contexts or background scopes.
                        await self.publish_event(
                            {
                                "id": request_id,
                                "type": "event",
                                "method": "plugins.changed",
                                "payload": {
                                    "generation": self.app.generation,
                                    "plugin_id": result["plugin_id"],
                                    "kind": result["kind"],
                                },
                            }
                        )
                    return result
                result = await self.plugin_management.set_enabled(
                    payload,
                    prepare_service=self._prepare,
                    publish_service=self._publish,
                )
                await self._announce_plugin_write(request_id, result)
                await self._notify_catalog(request_id)
                return result

            return await self._respond_or_apply_error(
                request_id, method, compute_plugin_management_result
            )
        if policy.handler is Handler.DESKTOP_PRESENCE:
            # App-level state, not a generation's: a settings reload must not
            # reset what the host last reported.
            async def compute_desktop_presence_result():
                return report_desktop_presence(self.app.desktop_presence, payload)

            return await self._respond_or_invalid_request(
                request_id, method, compute_desktop_presence_result
            )
        if policy.handler is Handler.ROLE_TASKS:

            async def compute_role_tasks_result():
                role_id = str(payload.get("role_id") or "")
                if method == "roles.tasks.list":
                    return {"tasks": self.role_tasks.list_tasks(role_id)}
                result = await self.role_tasks.cancel_task(role_id, payload["task_ref"])
                await self.publish_event(
                    {
                        "id": request_id,
                        "type": "event",
                        "method": "roles.tasks.updated",
                        "payload": {"role_id": role_id},
                    }
                )
                return result

            return await self._respond_or_invalid_request(
                request_id, method, compute_role_tasks_result
            )
        if not policy.admission_exempt and not self.app.accepting_work:
            return BridgeResponse(
                request_id,
                "response",
                method,
                error=BridgeError(
                    "runtime_reloading",
                    "正在更新渠道配置，请稍后重试",
                    {"request_outcome": "rejected"} if method == "chat.send" else {},
                ),
            )
        entry = self._owner(policy.owner_routing, payload)
        predecessor = None
        if method in ("chat.send", "chat.retry"):
            session_key = f"role:{payload.get('role_id', '')}"
            busy = [
                item
                for item in self._entries
                if item.service.chat_service.owns_chat_turn(session_key)
            ]
            supplement = method == "chat.send" and all(
                item.service.chat_service.can_supersede_chat_turn(session_key)
                for item in busy
            )
            if busy and not supplement:
                return BridgeResponse(
                    request_id,
                    "response",
                    method,
                    error=BridgeError(
                        "chat_busy",
                        "当前会话已有正在执行的聊天任务",
                        (
                            {"request_outcome": "rejected"}
                            if method == "chat.send"
                            else {}
                        ),
                    ),
                )
            # Generations are published in order; only actual owners participate.
            # Borrowed aliases from invalid requests are not accepted turns.
            predecessor = busy[-1] if busy and busy[-1] is not entry else None
        entry.requests += 1
        entry.idle.clear()
        try:
            async with entry.lease.retain() as lease:
                with bind_runtime(lease):
                    if predecessor is not None:
                        # The new runner awaits exact old cleanup; admission and
                        # invalid-request validation remain prompt and synchronous.
                        entry.service.chat_service.continue_chat_after(
                            session_key, predecessor.service.chat_service
                        )
                    response = await entry.service.handle(
                        request, emit_event=emit_event
                    )
                    if method == "session.sync" and response.error is None:
                        key = f"role:{payload.get('role_id', '')}"
                        response.payload["active_turn"] = next(
                            (
                                state
                                for item in reversed(self._entries)
                                if (
                                    state := item.service.chat_service.active_turn_state(
                                        key
                                    )
                                )
                                is not None
                            ),
                            None,
                        )
                    return response
        finally:
            entry.requests -= 1
            if not entry.requests:
                entry.idle.set()

    async def _announce_plugin_write(self, request_id, result):
        """Announces one plugin's config or enable write before its response.

        An in-generation replacement announces ``plugins.reloaded`` once when
        it settles. The settings application waits even on failure; a memo
        replay emits nothing. Other outcomes swap generations or refresh only.
        """
        if not result.get("reloaded_plugins"):
            await self._notify_applied(request_id, result)

    async def _notify_applied(self, request_id, result):
        """Announces actual publication once, while preserving refresh-only events."""
        entry = self._current
        if result["generation"] != entry.lease.generation:
            # An idempotent retry can return a result from a retired generation.
            return
        changed = entry.publication_pending
        # Claim publication before yielding so simultaneous saves/retries cannot
        # invalidate renderer contexts twice for the same committed generation.
        entry.publication_pending = False
        await entry.service.publish_event(
            {
                "id": request_id,
                "type": "event",
                "method": "runtime.applied",
                "payload": {
                    "epoch": PROCESS_EPOCH,
                    "generation": result["generation"],
                    "changed": changed,
                },
            }
        )

    def _plugins_reloaded(
        self, operation_id: str, generation: int, plugin_ids: tuple[str, ...]
    ) -> asyncio.Task[None]:
        """Announces plugins reloaded, loaded or unloaded in the generation, once.

        Called synchronously after the uninterruptible replacement settles,
        including rollback to the old config and partially failed restores. The
        event goes out even when the saving request was cancelled after the
        drain; the request itself only waits for it to keep the event ahead of
        its response. Only these plugins' renderer contexts, background entries
        and native sessions are replaced. A committed write also invalidates
        public settings with ``changed=False`` without retiring other contexts.
        """
        kernel = self.app.core.plugin_manager
        states = {view.plugin_id: view.state for view in kernel.views()}
        # FAILED (including a failed restore) is not a user disable. Only
        # disabled roots and their blocked hard dependents have that cause.
        disabled_closure = {
            dependent
            for plugin_id in plugin_ids
            if states.get(plugin_id) == "DISABLED"
            for dependent in kernel.kernel.closure(
                plugin_id, optional=False, among=plugin_ids
            )
        }
        disabled = tuple(
            plugin_id
            for plugin_id in plugin_ids
            if plugin_id in disabled_closure
            and states.get(plugin_id) in {"DISABLED", "BLOCKED"}
        )
        return self._reload_events.spawn(
            self._notify_reloaded(operation_id, generation, plugin_ids, disabled),
            name="plugins-reloaded-event",
        )

    async def _notify_reloaded(
        self,
        operation_id: str,
        generation: int,
        plugin_ids: tuple[str, ...],
        disabled_plugin_ids: tuple[str, ...],
    ) -> None:
        entry = self._current
        if generation != entry.lease.generation:
            return
        await entry.service.publish_event(
            {
                "id": operation_id,
                "type": "event",
                "method": "plugins.reloaded",
                "payload": {
                    "generation": generation,
                    "plugin_ids": list(plugin_ids),
                    "disabled_plugin_ids": list(disabled_plugin_ids),
                },
            }
        )
        await entry.service.publish_event(
            {
                "id": operation_id,
                "type": "event",
                "method": "chat.context.updated",
                "payload": all_contexts_invalidated(),
            }
        )
        await entry.service.publish_event(
            {
                "id": operation_id,
                "type": "event",
                "method": "memory.provider.updated",
                "payload": {},
            }
        )
        await self._notify_catalog(operation_id)
        # Replacement also fires for rollback. Only an established committed
        # receipt invalidates public settings; private restoration events stay intact.
        if self.settings.operation(operation_id, PROCESS_EPOCH)["found"]:
            await self._notify_applied(
                operation_id, {"generation": generation, "changed": False}
            )

    async def _notify_catalog(self, request_id: str) -> None:
        """Publish a safe invalidation from the actual current catalog projection."""
        catalog = self.plugin_management.public_catalog()
        await self.publish_event(
            {
                "id": request_id,
                "type": "event",
                "method": "plugins.catalog.updated",
                "payload": {
                    key: catalog[key] for key in ("epoch", "generation", "revision")
                },
            }
        )

    async def _respond_or_apply_error(self, request_id: str, method: str, compute):
        """Runs one SETTINGS/PLUGIN_CONFIG/PLUGIN_MANAGEMENT handler.

        These three branches share one shape: call into a runtime-apply-style
        helper, then turn a ``RuntimeApplyError`` into a structured
        ``BridgeError`` response. Centralized here so that shape is written
        once instead of once per branch.
        """
        try:
            result = await compute()
            return BridgeResponse(request_id, "response", method, result)
        except Exception as exc:
            if method in {
                "plugin.config.read",
                "plugin.config.patch",
                "plugin.config.operation",
            }:
                exc = safe_config_failure(exc)
            elif method in {
                "plugins.catalog",
                "plugins.operation",
                "plugins.enable",
                "plugins.trust.confirm",
            } or method.startswith("plugins.packages."):
                exc = safe_plugin_failure(exc)
            elif not isinstance(exc, RuntimeApplyError):
                raise
            return BridgeResponse(
                request_id,
                "response",
                method,
                error=BridgeError(exc.code, str(exc), exc.details),
            )

    async def _respond_or_invalid_request(self, request_id: str, method: str, compute):
        """Runs one app-level handler, mapping rejected input to ``invalid_request``.

        Shared by the ROLE_TASKS and DESKTOP_PRESENCE branches. The role-task
        branch has always mapped ``KeyError``/``ValueError``/``RuntimeError``;
        the presence report only ever raises ``ValueError``, for a non-boolean
        ``present``, so the wider set does not change its behavior.
        """
        try:
            result = await compute()
        except (KeyError, ValueError, RuntimeError) as error:
            return BridgeResponse(
                request_id,
                "response",
                method,
                error=BridgeError("invalid_request", str(error)),
            )
        return BridgeResponse(request_id, "response", method, result)

    def _owner(self, routing: OwnerRouting, payload):
        for entry in self._entries:
            service = entry.service
            if (
                routing is OwnerRouting.BUSY_CHAT_SESSION
                and service.chat_service.owns_chat_turn(
                    str(payload.get("session_key") or ""),
                    str(payload.get("turn_id") or ""),
                )
            ):
                return entry
        return self._current

    def resolve_method_policy(self, method: str) -> MethodPolicy:
        """Resolves dispatch policy, consulting the active generation's RPC registry."""
        return resolve_plugin_method_policy(method, self._plugin_rpc_registry)

    def _plugin_rpc_registry(self) -> "PluginRpcRegistry[MethodPolicy]":
        """Returns the active generation's plugin RPC registry.

        Only called for ``<pluginId>.<method>`` requests (see
        ``resolve_plugin_method_policy``); other methods never touch
        ``self.app.core``.
        """
        return self.app.core.plugin_rpc

    def _prepare(self, core):
        service = build_desktop_service(core, self.roles, activate_transport=False)
        return service

    def _publish(self, service):
        previous = self._current
        previous.service.observe_shared_state(False)
        service.observe_shared_state(True)
        if previous.service.plugin_rpc_registry is not None:
            previous.service.plugin_rpc_registry.communication.retire()
        self._current = _ServiceGeneration(
            service, self.app.pin(), publication_pending=True
        )
        service.register_desktop_push_channel(self.app.core.push_tool)
        self._entries.append(self._current)
        for listener, plugin_events in self._listeners.items():
            service.add_event_listener(listener, plugin_events=plugin_events)
        self._retirements.spawn(self._retire(previous), name="desktop-runtime-retire")

    async def _retire(self, entry):
        if entry.requests:
            await entry.idle.wait()
        await entry.service.chat_service.drain()
        kernel = entry.lease.core.plugin_manager
        if kernel is not None:
            await kernel.drain()
        await self._close_entry(entry)

    async def _close_entry(self, entry: _ServiceGeneration) -> None:
        """Closes one generation's service and releases its lease exactly once.

        The close runs as its own task so cancelling a retirement (bridge
        shutdown) cannot interrupt it half way: the entry stays in
        ``_entries`` until its lease is really released, and ``aclose`` joins
        the in-flight close instead of dropping the lease.
        """
        if entry.closing is None:
            entry.closing = asyncio.create_task(
                self._release_entry(entry), name="desktop-runtime-close"
            )
        await asyncio.shield(entry.closing)

    async def _release_entry(self, entry: _ServiceGeneration) -> None:
        try:
            await run_cleanup_steps(
                ("desktop.service.close", entry.service.aclose),
                ("desktop.runtime.release", entry.lease.release),
            )
        finally:
            self._entries.remove(entry)

    async def aclose(self) -> None:
        """Cancels tasks only when the desktop bridge itself is shutting down."""
        self.plugin_management.packages.public.close()
        self._listeners.clear()
        self._retirements.cancel_all()
        await self._retirements.drain()
        await self._reload_events.drain()
        # Each close removes its own entry once the lease is released.
        await run_cleanup_steps(
            *[
                ("desktop.runtime.close", partial(self._close_entry, entry))
                for entry in list(self._entries)
            ]
        )
        if self._retirements.errors:
            raise ExceptionGroup(
                "Desktop runtime retirement failed", self._retirements.errors
            )
        if self._reload_events.errors:
            raise ExceptionGroup(
                "Plugin reload notification failed", self._reload_events.errors
            )
