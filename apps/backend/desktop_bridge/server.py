from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any, TextIO, cast

from bootstrap.app import AppRuntime
from bootstrap.tools import CoreRuntime
from core.common.cleanup import run_cleanup_steps
from core.roles import RoleStore
from desktop_bridge.request_dispatcher import BridgeRequestDispatcher
from desktop_bridge.runtime.factory import build_desktop_service
from desktop_bridge.stream_writer import BridgeStreamWriter
from desktop_bridge import operation_context
from desktop_bridge.chat_operations import operation_for_send
from shiori_sdk.bridge import BridgeError, BridgeResponse
from shiori_sdk.errors import summarize_exception_for_user
from client_api.admission import AdmissionDenied, PreparePayload, admit_request
from client_api.caller import ClientCaller
from client_api.observation import ClientObservation
from client_api.files import ClientFiles
from client_api.native_channel import NativeParentChannel
from client_api.contracts.protocol import response_payload
from desktop_bridge.memory_reads import MemoryReadAdapter
from desktop_bridge.runtime.apply import RuntimeApplyError
from desktop_bridge.method_policy import MethodPolicy
from shiori_sdk.rpc import Concurrency, PluginRpcError

logger = logging.getLogger("desktop.bridge")

ReadLine = Callable[[], Awaitable[str | None]]
WritePayload = Callable[[dict[str, Any]], Awaitable[None]]
# Public connection slots do not own work that survives their disconnection.
_MAX_PENDING_INVOCATIONS = 64


class DesktopBridgeServer:
    """Owns one shared service and scheduler; transports only own their connections."""

    def __init__(
        self,
        runtime: CoreRuntime,
        *,
        app: AppRuntime | None = None,
        config_path: Path | None = None,
    ) -> None:
        self.runtime = runtime
        registry = runtime.role_runtime_registry
        repository = registry.repository if registry is not None else None
        self.role_store = (
            repository.store
            if repository is not None
            else RoleStore(runtime.session_manager.workspace)
        )
        if app is not None:
            if config_path is None:
                raise ValueError("config_path required for runtime reload")
            from desktop_bridge.runtime.service import ReloadableDesktopService

            self.service = ReloadableDesktopService(app, config_path, self.role_store)
        else:
            self.service = build_desktop_service(runtime, self.role_store)
        self.files = ClientFiles(
            runtime.session_manager.workspace,
            self.role_store,
            self.service.client_session_store,
            card_resource=self.service.resolve_client_card_resource,
            card_borrow=self.service.borrow_client_card_resource,
            conversations=self.service.client_conversations,
        )
        self._memory = MemoryReadAdapter(
            kernel_provider=lambda: (app.core if app else runtime).plugin_manager,
            registry_provider=lambda: (app.core if app else runtime).plugin_rpc,
            generation_provider=lambda: app.generation if app else "single",
            role_store=self.role_store,
        )
        self._dispatcher = BridgeRequestDispatcher(
            policy_resolver=self.service.resolve_method_policy
        )
        self._closing = asyncio.Event()
        self._connections: set[asyncio.Task[Any]] = set()
        self._close_task: asyncio.Task[None] | None = None
        self.remote_access = None
        self._invocations: set[asyncio.Future[BridgeResponse]] = set()
        self.native_parent = NativeParentChannel(
            os.environ.get("SHIORI_DESKTOP_APPLICATION_SESSION_ID"),
            self.service.publish_event,
        )
        from client_api.native_host import InstanceHostControl

        self.instance_control = InstanceHostControl(self)
        from client_api.diagnostics import ClientDiagnostics
        from client_api.resource_leases import MainResourceLeases

        self.diagnostics = ClientDiagnostics(self)
        self.files.resources.diagnostics = self.diagnostics
        self.resource_leases = MainResourceLeases(
            self.files.resources, self.native_parent
        )

    def set_remote_access(self, controller) -> None:
        """Both authenticated clients share this one process-owned access registry."""
        self.remote_access = controller
        controller.management.bind_events(self.service.publish_event)
        controller.bind_scope_cleanup(self._invalidate_scope)

    def _invalidate_scope(self, scope: str) -> None:
        """Withdraw only unconfirmed caller resources; accepted journals keep ownership."""
        self.diagnostics.invalidate_scope(scope)
        management = getattr(self.service, "plugin_management", None)
        if management is not None:
            management.packages.public.invalidate_scope(scope)

    async def invoke(
        self,
        request: dict[str, Any],
        *,
        before_execute: Callable[[], None] | None = None,
        caller_scope: str = "local",
        operation_fingerprint: str | None = None,
        caller: ClientCaller | None = None,
        prepare_payload: PreparePayload | None = None,
    ) -> BridgeResponse:
        """Schedule business work, admitting authenticated clients exactly once.

        Server-side integrations omit ``caller`` and retain the internal contract.
        Authenticated adapters supply their server-derived identity and share the
        strict owner request models. Cancellation never owns accepted work.
        Shared process controls retain this server-derived caller identity.
        """
        if caller is not None:
            try:
                request = admit_request(request, caller)
            except AdmissionDenied as exc:
                return BridgeResponse(
                    str(request.get("id") or "bridge-request"),
                    "response",
                    str(request.get("method") or "invalid_request"),
                    error=exc.error,
                )
            caller_scope = caller.receipt_scope
        else:
            caller = ClientCaller.internal(caller_scope, before_execute)
        if self._closing.is_set():
            raise RuntimeError("desktop bridge 已关闭")
        if len(self._invocations) >= _MAX_PENDING_INVOCATIONS:
            return BridgeResponse(
                id=str(request.get("id") or "bridge-request"),
                type="response",
                method=str(request.get("method") or "bridge.internal"),
                error=BridgeError("busy", "手机请求繁忙，请稍后重试"),
            )
        memory_target = self._prepare_memory(request)
        result: asyncio.Future[BridgeResponse] = (
            asyncio.get_running_loop().create_future()
        )
        self._invocations.add(result)
        result.add_done_callback(self._release_invocation)

        async def execute() -> None:
            scope_token = operation_context.caller_scope.set(caller_scope)
            fingerprint_token = operation_context.operation_fingerprint.set(
                operation_fingerprint
            )
            try:
                caller.recheck()
                response = await self._execute(
                    request,
                    caller=caller,
                    prepare_payload=prepare_payload,
                    memory_target=memory_target,
                )
                caller.recheck()
            except asyncio.CancelledError:
                result.cancel()
                raise
            except Exception as exc:
                result.set_exception(exc)
            else:
                result.set_result(response)
            finally:
                operation_context.caller_scope.reset(scope_token)
                operation_context.operation_fingerprint.reset(fingerprint_token)

        self._dispatcher.submit(
            request, execute, policy=self._memory_policy(request, memory_target)
        )
        return await asyncio.shield(result)

    def _release_invocation(self, result: asyncio.Future[BridgeResponse]) -> None:
        # Release only actual completion, never the lifetime of a socket waiter.
        self._invocations.discard(result)
        if not result.cancelled():
            # A disconnected caller may no longer await an authorization error.
            _ = result.exception()

    def _prepare_memory(self, request):
        """Capture the actual guarded handler and its policy before scheduling."""
        method = request.get("method")
        if method not in {
            "roles.memory.documents",
            "roles.memory.semantic.list",
            "roles.memory.semantic.detail",
        }:
            return None
        try:
            return self._memory.prepare(method, request.get("payload") or {})
        except Exception as exc:
            return exc

    def _memory_policy(self, request, target):
        if target is not None and not isinstance(target, Exception):
            return target.policy
        if request.get("method") == "memory.provider" or target is not None:
            return MethodPolicy(concurrency=Concurrency.READ_ONLY)
        return None

    async def _memory_response(self, request, target):
        request_id, method = request.get("id", "bridge-request"), request["method"]
        try:
            if isinstance(target, Exception):
                raise target
            result = (
                self._memory.provider()
                if method == "memory.provider"
                else await self.service.execute_memory_read(target)
            )
            return BridgeResponse(
                request_id, "response", method, response_payload(method, result)
            )
        except PluginRpcError as exc:
            known = {
                "memory_provider_changed": "记忆服务已更换，请刷新后重试",
                "memory_unavailable": "记忆服务暂不可用",
                "plugin_unavailable": "记忆服务暂不可用",
            }
            code = exc.code if exc.code in known else "memory_read_failed"
            return BridgeResponse(
                request_id,
                "response",
                method,
                error=BridgeError(code, known.get(code, "记忆读取失败，请刷新后重试")),
            )
        except Exception:
            # Public provider failures must never disclose a plugin's raw error,
            # credential, local path or stack. Private plugin RPC is unchanged.
            logger.exception("Public memory read failed: %s", method)
            return BridgeResponse(
                request_id,
                "response",
                method,
                error=BridgeError("memory_read_failed", "记忆读取失败，请刷新后重试"),
            )

    async def _execute(
        self,
        request: dict[str, Any],
        *,
        caller: ClientCaller | None = None,
        prepare_payload: PreparePayload | None = None,
        memory_target=None,
    ) -> BridgeResponse:
        request_id = str(request.get("id") or "").strip() or "bridge-request"
        method = str(request.get("method") or "").strip() or "bridge.internal"
        rejection_known = True
        if method == "models.credential.readLocal" and (
            caller is None or caller.authority != "local_owner"
        ):
            return BridgeResponse(
                request_id,
                "response",
                method,
                error=BridgeError("forbidden", "仅限桌面设置"),
            )
        if method == "memory.provider" or memory_target is not None:
            return await self._memory_response(request, memory_target)
        try:
            # A retry must resolve its durable receipt before runtime admission
            # can reject it as busy or treat it as a natural-chat supplement.
            payload = request.get("payload", {})
            operation = None
            if (
                method == "chat.send"
                and isinstance(payload, dict)
                and "operation_id" in payload
            ):
                operation = operation_for_send(
                    payload, str(payload.get("turn_id") or request_id)
                )
                if operation is not None:
                    # A failed lookup may hide an earlier accepted attempt.
                    # Only a confirmed receipt miss proves preparation is safe
                    # to reject without losing an unresolved operation.
                    rejection_known = False
                    token = operation_context.operation_fingerprint.set(
                        operation.fingerprint
                    )
                    try:
                        existing = await self.service.handle(
                            {
                                "id": request_id,
                                "method": "chat.operation",
                                "payload": {
                                    "role_id": payload.get("role_id"),
                                    "operation_id": operation.operation_id,
                                },
                            },
                            emit_event=self.service.publish_event,
                        )
                    finally:
                        operation_context.operation_fingerprint.reset(token)
                    if existing.error is not None or existing.payload.get("found"):
                        return BridgeResponse(
                            request_id,
                            "response",
                            method,
                            existing.payload,
                            existing.error,
                        )
                    rejection_known = True
            if self.remote_access is not None and method.startswith("remote."):
                rejection_known = False
                controlled = await self.remote_access.management.handle(
                    method,
                    payload,
                    caller or ClientCaller.internal(),
                )
                if controlled is not None:
                    return BridgeResponse(request_id, "response", method, controlled)
            if method == "instance.info" or method.startswith("instance.host."):
                rejection_known = False
                controlled = await self.instance_control.handle(
                    method,
                    payload,
                    caller or ClientCaller.internal(),
                )
                if controlled is not None:
                    return BridgeResponse(request_id, "response", method, controlled)
            if method.startswith("diagnostics."):
                controlled = await self.diagnostics.handle(
                    method, payload, caller or ClientCaller.internal()
                )
                if controlled is not None:
                    return BridgeResponse(request_id, "response", method, controlled)
            if method in {"resources.borrowLocal", "resources.releaseLocal"}:
                controlled = self.resource_leases.handle(
                    method, payload, caller or ClientCaller.internal()
                )
                assert controlled is not None
                return BridgeResponse(request_id, "response", method, controlled)
            # Public attachment IDs are resolved only after a durable receipt
            # has had a chance to answer a retry whose upload already expired.
            file_result = await self.files.handle(method, payload)
            if file_result is not None:
                return BridgeResponse(request_id, "response", method, file_result)
            prepared = (
                prepare_payload(method, payload)
                if prepare_payload
                else self.files.prepare(method, payload)
            )
            fingerprint_token = operation_context.operation_fingerprint.set(
                operation.fingerprint if operation is not None else None
            )
            files_token = operation_context.prepared_files.set(self.files)
            caller_token = operation_context.request_caller.set(caller)
            try:
                execution_payload = dict(prepared.payload if prepared else payload)
                if method == "notifications.sync":
                    # Never let the caller select a different device progress namespace.
                    if self.remote_access is None:
                        raise ValueError("当前实例身份不可用")
                    instance_id = self.remote_access.status()["instance_id"]
                    if not instance_id:
                        raise ValueError("当前实例身份不可用")
                    execution_payload["_instance_id"] = instance_id
                if method == "chat.cancel" and "role_id" in execution_payload:
                    execution_payload["session_key"] = (
                        f"role:{execution_payload['role_id'].strip()}"
                    )
                # From this boundary onward even a validation-shaped failure
                # may follow persistence, runtime effects or upload retention.
                rejection_known = False
                response = await self.service.handle(
                    {**request, "payload": execution_payload},
                    emit_event=self.service.publish_event,
                )
                if prepared is not None and response.error is None:
                    prepared.accepted()
                return response
            finally:
                operation_context.request_caller.reset(caller_token)
                operation_context.prepared_files.reset(files_token)
                operation_context.operation_fingerprint.reset(fingerprint_token)
                if prepared is not None:
                    prepared.release()
        except RuntimeApplyError as exc:
            return BridgeResponse(
                request_id,
                "response",
                method,
                error=BridgeError(exc.code, str(exc), exc.details),
            )
        except (ValueError, FileNotFoundError) as exc:
            return BridgeResponse(
                request_id,
                "response",
                method,
                error=BridgeError(
                    "invalid_request",
                    str(exc),
                    {"request_outcome": "rejected"} if rejection_known else {},
                ),
            )
        except Exception as exc:
            if method.startswith(("instance.", "diagnostics.")):
                return BridgeResponse(
                    request_id,
                    "response",
                    method,
                    error=BridgeError(
                        "instance_action_failed", "实例操作未能完成，请重新读取状态"
                    ),
                )
            logger.exception("desktop bridge request failed: %s", method)
            return BridgeResponse(
                id=request_id,
                type="response",
                method=method,
                error=BridgeError(
                    code="internal_error",
                    message="本地服务处理失败，请查看详情",
                    details={
                        "detail": summarize_exception_for_user(exc),
                        **({"request_outcome": "rejected"} if rejection_known else {}),
                    },
                ),
            )

    async def serve_streams(
        self,
        *,
        read_line: ReadLine,
        write_payload: WritePayload,
        caller: ClientCaller | None = None,
        observation: ClientObservation | None = None,
    ) -> None:
        """Attach a transport without giving it ownership of accepted work."""
        if self._closing.is_set():
            raise RuntimeError("desktop bridge 已关闭")
        connection = asyncio.current_task()
        assert connection is not None
        self._connections.add(connection)
        self.service.start_background_tasks()
        writer = BridgeStreamWriter(write_payload)
        disconnected = asyncio.Event()
        plugin_contexts: dict[tuple[str, str], str] = {}
        # serve_streams is the private owner transport, also used by stdio.
        client_caller = caller or ClientCaller.local_owner()
        observed = observation or ClientObservation()

        async def _emit(payload: dict[str, Any]) -> None:
            # Delivery belongs to this connection. A disconnected or slow reader
            # cannot fail a committed turn or block another connection's events.
            if not disconnected.is_set() and not writer.send(observed.event(payload)):
                disconnected.set()

        async def _handle_request(request: dict[str, Any], memory_target=None) -> None:
            before = observed.watermark
            try:
                admitted = admit_request(request, client_caller)
            except AdmissionDenied as exc:
                response = BridgeResponse(
                    str(request.get("id") or "bridge-request"),
                    "response",
                    str(request.get("method") or "invalid_request"),
                    error=exc.error,
                )
            else:
                scope_token = operation_context.caller_scope.set(
                    client_caller.receipt_scope
                )
                try:
                    client_caller.recheck()
                    response = await self._execute(
                        admitted, caller=client_caller, memory_target=memory_target
                    )
                    client_caller.recheck()
                finally:
                    operation_context.caller_scope.reset(scope_token)
            _track_plugin_context(request, response)
            if response.method == "session.sync" and response.error is None:
                response.payload = observed.snapshot(response.payload, before)
            # Responses are private to their initiating connection, even when
            # another client happens to use the same request id.
            await _emit(response.to_dict())

        def _track_plugin_context(
            request: dict[str, Any], response: BridgeResponse
        ) -> None:
            payload = request.get("payload")
            if response.error is not None or not isinstance(payload, dict):
                return
            method = request.get("method")
            owner = str(payload.get("owner") or "")
            generation = str(payload.get("generation") or "")
            if method == "plugins.communication.open":
                generation = str(response.payload.get("generation") or "")
                if disconnected.is_set():
                    # An accepted open may finish after its socket has gone.
                    self.service.release_plugin_context(
                        owner=owner, generation=generation
                    )
                else:
                    plugin_contexts[(generation, owner)] = str(
                        payload.get("renderer") or ""
                    )
            elif method == "plugins.communication.close":
                plugin_contexts.pop((generation, owner), None)
            elif method == "plugins.communication.disconnect":
                renderer = str(payload.get("renderer") or "")
                for key, context_renderer in tuple(plugin_contexts.items()):
                    if context_renderer == renderer:
                        plugin_contexts.pop(key)

        async def _read_requests() -> None:
            while not self._closing.is_set():
                raw = await read_line()
                if raw is None:
                    return
                raw = raw.strip()
                if not raw:
                    continue
                try:
                    request = json.loads(raw)
                    if not isinstance(request, dict):
                        raise ValueError("request 必须是对象")
                except (json.JSONDecodeError, ValueError) as exc:
                    await _emit(
                        BridgeResponse(
                            id="bridge-request",
                            type="response",
                            method="invalid_request",
                            error=BridgeError(code="invalid_request", message=str(exc)),
                        ).to_dict()
                    )
                else:
                    request = cast(dict[str, Any], request)
                    try:
                        admitted = admit_request(request, client_caller)
                    except AdmissionDenied:
                        await _handle_request(request)
                        continue
                    target = self._prepare_memory(admitted)
                    self._dispatcher.submit(
                        admitted,
                        lambda request=admitted, target=target: _handle_request(
                            request, target
                        ),
                        policy=self._memory_policy(admitted, target),
                    )
                await asyncio.sleep(0)

        self.service.add_event_listener(_emit)
        reader = asyncio.create_task(_read_requests(), name="bridge-connection-reader")
        writer_done = asyncio.create_task(writer.wait_closed())
        stopped = asyncio.create_task(self._closing.wait())
        detached = asyncio.create_task(disconnected.wait())
        tasks = (reader, writer_done, stopped, detached)
        try:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                _ = task.result()
        except (ConnectionError, OSError):
            logger.debug("bridge connection closed", exc_info=True)
        finally:
            disconnected.set()
            self.service.remove_event_listener(_emit)
            # A renderer id survives socket reconnects. Revoke exact owners so
            # a new connection's freshly opened contexts remain untouched.
            for generation, owner in plugin_contexts:
                self.service.release_plugin_context(owner=owner, generation=generation)
            plugin_contexts.clear()
            for task in tasks:
                _ = task.cancel()
            _ = await asyncio.gather(*tasks, return_exceptions=True)
            await writer.aclose()
            self._connections.discard(connection)

    async def aclose(self) -> None:
        """Stop all connections and accepted work only at the process boundary."""
        if self._close_task is None:
            self._closing.set()
            self._close_task = asyncio.create_task(self._close())
        await asyncio.shield(self._close_task)

    async def _close(self) -> None:
        if self._connections:
            _ = await asyncio.gather(*tuple(self._connections), return_exceptions=True)
        await run_cleanup_steps(
            ("bridge.resource-leases.close", self.resource_leases.aclose),
            ("bridge.diagnostics.close", self.diagnostics.aclose),
            ("bridge.native.close", self.native_parent.aclose),
            ("bridge.requests.close", self._close_requests),
            ("bridge.service.close", self.service.aclose),
        )

    async def _close_requests(self) -> None:
        try:
            await self._dispatcher.aclose(cancel=True)
        finally:
            # Jobs cancelled while waiting for a lane never enter execute().
            for result in tuple(self._invocations):
                _ = result.cancel()

    async def serve_stdio(self, *, output: TextIO | None = None) -> None:
        """Attach the legacy JSON-lines adapter; its owner decides when to exit."""
        protocol_output = sys.stdout if output is None else output
        for stream in (sys.stdin, protocol_output, sys.stderr):
            if hasattr(stream, "reconfigure"):
                stream.reconfigure(encoding="utf-8", errors="strict")

        async def _read_line() -> str | None:
            line = await asyncio.to_thread(sys.stdin.readline)
            return line or None

        async def _write_payload(payload: dict[str, Any]) -> None:
            text = json.dumps(payload, ensure_ascii=False) + "\n"
            _ = await asyncio.to_thread(protocol_output.write, text)
            _ = await asyncio.to_thread(protocol_output.flush)

        await self.serve_streams(read_line=_read_line, write_payload=_write_payload)
