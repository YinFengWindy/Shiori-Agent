"""Public plugin intents and safe original receipts over the existing runtime owners."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
from collections import OrderedDict
from copy import deepcopy
from dataclasses import dataclass
from typing import TYPE_CHECKING

from core.common.cancellation import finish_started
from desktop_bridge.operation_context import PROCESS_EPOCH, caller_scope, request_caller
from .apply import RuntimeApplyError, RuntimeApplyRejected

if TYPE_CHECKING:
    from .plugin_management import RuntimePluginManagement


@dataclass
class _Attempt:
    fingerprint: str
    method: str
    future: asyncio.Future
    result: dict | None = None


def safe_plugin_failure(error: Exception) -> RuntimeApplyError:
    """Neither public responses nor memo recovery disclose arbitrary plugin errors."""
    reasons = {
        "runtime_epoch_conflict": "后端已重新启动，请重新读取",
        "runtime_generation_conflict": "运行状态已变化，请重新读取",
        "runtime_operation_conflict": "操作 ID 已用于其他插件操作",
        "plugin_candidate_changed": "插件候选或内容已变化，请重新读取",
        "plugin_not_admitted": "插件尚未通过准入检查",
        "plugin_reload_busy": "插件仍在执行任务，请等待后重新读取状态",
        "plugin_restart_required": "此插件需要重启应用后生效",
        "plugin_package_busy": "插件包准备额度已满，请取消已有预览后重试",
        "plugin_package_unknown": "原插件包准备已不可用，请读取原操作状态",
        "plugin_package_invalid": "安装包无效或目标已变化，请重新选择",
        "plugin_operation_partial": "部分操作已生效，请读取原操作状态",
        "plugin_operation_busy": "插件操作仍在处理中，请稍后重试",
    }
    code = (
        error.code
        if isinstance(error, RuntimeApplyError)
        else "plugin_operation_failed"
    )
    message = reasons.get(code)
    if message is None:
        code, message = "plugin_operation_failed", "插件操作未能完成，请重新读取状态"
    failure = (
        RuntimeApplyRejected
        if isinstance(error, RuntimeApplyRejected)
        else RuntimeApplyError
    )
    return failure(code, message)


class PublicPluginManagement:
    """Keep public intent receipts; settings and package owners retain all write locks."""

    def __init__(self, management: RuntimePluginManagement) -> None:
        self.management = management
        self._attempts: OrderedDict[tuple[str, str], _Attempt] = OrderedDict()

    @staticmethod
    def check_epoch(payload: dict) -> None:
        """A fresh action cannot apply to another backend process."""
        if payload["expected_epoch"] != PROCESS_EPOCH:
            raise RuntimeApplyRejected("runtime_epoch_conflict", "后端已变化")

    def target(self, reference: str):
        """Resolve the exact current candidate rather than a same-ID replacement."""
        self.recheck()
        kernel = self.management._plugin_kernel()
        try:
            if kernel is None:
                raise ValueError("runtime unavailable")
            return self.management.catalog.resolve(reference, kernel.discover())
        except ValueError:
            raise RuntimeApplyRejected(
                "plugin_candidate_changed", "插件候选已变化"
            ) from None

    @staticmethod
    def recheck() -> None:
        """Use the real authenticated caller after waiting for an owning lock."""
        caller = request_caller.get()
        if caller is not None:
            caller.recheck()

    def applied(self, operation_id: str, result: dict, **extra) -> dict:
        """Preserve the actual original generation and public partial outcome."""
        return {
            "operation_id": operation_id,
            "epoch": PROCESS_EPOCH,
            "generation": result.get("generation", self.management._app.generation),
            "changed": bool(result.get("changed") or result.get("reloaded_plugins")),
            "restart_required": bool(result.get("restart_required")),
            **extra,
        }

    def operation(self, payload: dict) -> dict:
        """Queries never repeat target lookup, extraction, approval or disable work."""
        row = self._attempts.get((caller_scope.get(), payload["operation_id"]))
        result = (
            row.result
            if payload["expected_epoch"] == PROCESS_EPOCH
            and row is not None
            and row.method != "plugins.packages.preview"
            else None
        )
        if result is None and payload["expected_epoch"] == PROCESS_EPOCH:
            journal = self.management.packages.public.accepted_receipt(
                payload["operation_id"]
            )
            result = journal[1] if journal else None
        return {
            "found": result is not None,
            "operation_id": payload["operation_id"],
            "epoch": PROCESS_EPOCH,
            "result": deepcopy(result),
        }

    async def handle(self, method: str, payload: dict, **callbacks) -> dict:
        """Claim one bounded original intent before consulting mutable plugin state."""
        if method == "plugins.catalog":
            return self.management.public_catalog()
        if method == "plugins.operation":
            return self.operation(payload)
        if method == "plugins.packages.describe":
            self.check_epoch(payload)
            return self.management.packages.public.describe(payload)
        fingerprint = hashlib.sha256(
            json.dumps(
                [method, payload],
                sort_keys=True,
                ensure_ascii=False,
                separators=(",", ":"),
            ).encode()
        ).hexdigest()
        key = (caller_scope.get(), payload["operation_id"])
        previous = self._attempts.get(key)
        if previous is not None:
            if not hmac.compare_digest(previous.fingerprint, fingerprint):
                raise RuntimeApplyRejected(
                    "runtime_operation_conflict", "操作 ID 已占用"
                )
            return deepcopy(await asyncio.shield(previous.future))
        self.check_epoch(payload)
        journal = self.management.packages.public.accepted_receipt(
            payload["operation_id"]
        )
        if journal is not None:
            if not hmac.compare_digest(journal[0], fingerprint):
                raise RuntimeApplyRejected(
                    "runtime_operation_conflict", "操作 ID 已占用"
                )
            return journal[1]
        while len(self._attempts) >= 64:
            retired = next(
                (key for key, row in self._attempts.items() if row.future.done()), None
            )
            if retired is None:
                raise RuntimeApplyRejected("plugin_operation_busy", "插件操作过多")
            del self._attempts[retired]
        attempt = _Attempt(
            fingerprint, method, asyncio.get_running_loop().create_future()
        )
        self._attempts[key] = attempt

        async def execute():
            try:
                result = await self._execute(method, payload, attempt, **callbacks)
                attempt.result = deepcopy(result)
                attempt.future.set_result(result)
                return deepcopy(result)
            except asyncio.CancelledError:
                attempt.future.cancel()
                raise
            except Exception as error:
                failure = safe_plugin_failure(error)
                attempt.future.set_exception(failure)
                attempt.future.exception()
                raise failure from None

        return await finish_started(execute())

    async def _execute(
        self, method: str, payload: dict, attempt: _Attempt, **callbacks
    ):
        if method.startswith("plugins.packages."):
            return await self.management.packages.public.handle(
                method, payload, attempt=attempt, **callbacks
            )
        if method == "plugins.enable":
            result = await self.management.set_enabled(
                payload,
                resolve_target=lambda: self.target(
                    payload["candidate_ref"]
                ).manifest.id,
                fingerprint_payload={"method": method, "payload": payload},
                **callbacks,
            )
            return self.applied(payload["operation_id"], result)
        if method != "plugins.trust.confirm":
            raise RuntimeApplyRejected("plugin_operation_failed", "插件操作无效")
        selected = None
        was_trusted = False

        def resolve():
            nonlocal selected, was_trusted
            selected = self.target(payload["candidate_ref"])
            was_trusted = self.management.trust.describe(selected)["trusted"]
            if self.management.catalog.trust_ref(selected) != payload["trust_ref"]:
                raise RuntimeApplyRejected("plugin_candidate_changed", "插件内容已变化")
            return selected

        try:
            result = await self.management.trust.confirm(
                payload,
                resolve_target=resolve,
                fingerprint_payload={"method": method, "payload": payload},
                **callbacks,
            )
        except Exception:
            if (
                selected is not None
                and not was_trusted
                and self.management.trust.describe(selected)["trusted"]
            ):
                # Approval is durable even if setup or configuration publication fails.
                kernel = self.management._plugin_kernel()
                view = kernel.view(selected.candidate_id) if kernel else None
                restart = view is not None and view.state == "RESTART_REQUIRED"
                attempt.result = self.applied(
                    payload["operation_id"],
                    {"changed": True, "restart_required": restart},
                    trusted=True,
                    activation="restart_required" if restart else "failed",
                )
                raise RuntimeApplyError(
                    "plugin_operation_partial", "信任已保存但激活失败"
                ) from None
            raise
        state = result["state"]
        return self.applied(
            payload["operation_id"],
            {**result, "changed": bool(result.get("changed")) or not was_trusted},
            trusted=True,
            activation=(
                "active"
                if state == "ACTIVE"
                else (
                    "disabled"
                    if state == "DISABLED"
                    else "restart_required" if state == "RESTART_REQUIRED" else "failed"
                )
            ),
        )
