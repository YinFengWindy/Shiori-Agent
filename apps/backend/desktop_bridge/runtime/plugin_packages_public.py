"""Caller-owned package preparation over the original extraction and restart journal."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import time
from datetime import datetime, UTC
from collections import OrderedDict
from typing import TYPE_CHECKING

from agent.plugin_host.package_fingerprint import inspect_package_content
from client_api.uploads import UPLOAD_TTL_SECONDS
from desktop_bridge.operation_context import PROCESS_EPOCH, caller_scope, prepared_files
from .apply import RuntimeApplyError, RuntimeApplyRejected
from .plugin_package_archive import MAX_PACKAGE_BYTES
from .plugin_package_store import application_session, owned_child

logger = logging.getLogger(__name__)

if TYPE_CHECKING:
    from .plugin_packages import RuntimePluginPackages
    from .plugin_package_store import PackageOperation


class PublicPluginPackages:
    """Unconfirmed stages have leases; accepted journals retain startup ownership."""

    def __init__(self, packages: RuntimePluginPackages) -> None:
        self.packages = packages
        self._reserved: dict[str, int] = {}
        self._expiry: asyncio.TimerHandle | None = None
        self._closed = False
        self._retired: OrderedDict[tuple[str, str], tuple[str, str]] = OrderedDict()
        # The narrow package lock spans uninstall's asynchronous settings disable.
        # Settings continues to own its own commit lock; no caller holds it here.
        self.lock = asyncio.Lock()

    def expire(self) -> None:
        """Only reclaim expired unconfirmed stages belonging to this application."""
        now = time.time()
        for operation in self.packages.store.list():
            if (
                operation.session == application_session()
                and operation.status == "preview"
                and operation.expires_at
                and operation.expires_at <= now
            ):
                self.remove_preview(operation)

    def remove_preview(self, operation: PackageOperation) -> None:
        """Remember only an unconfirmed identity whose owned bytes were really removed."""
        if operation.status != "preview":
            raise ValueError("已确认的插件操作不能取消")
        self.packages.store.remove(operation.token)
        key = (operation.caller_scope or "local", operation.token)
        self._retired[key] = (operation.preview_operation_id, operation.attachment_id)
        while len(self._retired) > 64:
            self._retired.popitem(last=False)

    def _was_released(self, selector: dict) -> bool:
        scope = caller_scope.get()
        if selector["kind"] == "preview":
            return (scope, selector["preview_id"]) in self._retired
        return any(
            owner == scope
            and value == (selector["operation_id"], selector["attachment_id"])
            for (owner, _token), value in self._retired.items()
        )

    def schedule_expiry(self) -> None:
        """Use the original fixed deadline, without sliding it on reads or retries."""
        if self._expiry is not None:
            self._expiry.cancel()
            self._expiry = None
        if self._closed:
            return
        deadlines = [
            row.expires_at
            for row in self.packages.store.list()
            if row.session == application_session()
            and row.status == "preview"
            and row.expires_at
        ]
        if deadlines:
            self._expiry = asyncio.get_running_loop().call_later(
                max(0, min(deadlines) - time.time()), self._on_expiry
            )

    def _on_expiry(self) -> None:
        self._expiry = None
        try:
            self.expire()
        except (OSError, ValueError):
            # Failed filesystem cleanup retains ownership and quota; retry is
            # bounded rather than spinning on an already elapsed deadline.
            logger.error("Plugin preview expiry cleanup failed")
            self._expiry = asyncio.get_running_loop().call_later(60, self._on_expiry)
        else:
            self.schedule_expiry()

    def reserve(self, scope: str):
        """Reserve the full 64 MiB expansion before allocation, including native input."""
        self.expire()
        current = [row for row in self.packages.store.list() if row.status == "preview"]
        count = len(current) + sum(self._reserved.values())
        owned = sum((row.caller_scope or "local") == scope for row in current)
        if (
            self._closed
            or count >= 8
            or owned + self._reserved.get(scope, 0) >= 4
            or (count + 1) * MAX_PACKAGE_BYTES > 512 * 1024 * 1024
        ):
            raise RuntimeApplyRejected("plugin_package_busy", "插件包准备额度已满")
        self._reserved[scope] = self._reserved.get(scope, 0) + 1

        def release():
            self._reserved[scope] -= 1
            if not self._reserved[scope]:
                del self._reserved[scope]

        return release

    def invalidate_scope(self, scope: str) -> None:
        """Revocation releases previews, while approved pending operations survive."""
        for row in self.packages.store.list():
            if (
                row.caller_scope == scope
                and row.status == "preview"
                and row.session == application_session()
            ):
                self.remove_preview(row)
        self.schedule_expiry()

    def close(self) -> None:
        """A backend restart leaves same-main-session journals available for recovery."""
        self._closed = True
        if self._expiry is not None:
            self._expiry.cancel()
            self._expiry = None

    def accepted_receipt(self, operation_id: str) -> tuple[str, dict] | None:
        """The persisted original acceptance survives only while its journal is owned."""
        row = next(
            (
                row
                for row in self.packages.store.list()
                if row.caller_scope == caller_scope.get()
                and row.session == application_session()
                and row.status == "pending"
                and row.accepted_operation_id == operation_id
            ),
            None,
        )
        return (
            (row.accepted_fingerprint, self.accepted(row.plugin_id, operation_id))
            if row
            else None
        )

    def _find(self, selector: dict) -> PackageOperation | None:
        self.expire()
        scope = caller_scope.get()
        if selector["kind"] == "preview":
            try:
                row = self.packages.store.read(selector["preview_id"])
            except FileNotFoundError:
                return None
            if row.caller_scope != scope:
                raise RuntimeApplyRejected(
                    "plugin_package_unknown", "插件包准备不属于当前申请者"
                )
        else:
            row = next(
                (
                    row
                    for row in self.packages.store.list()
                    if row.caller_scope == scope
                    and row.preview_operation_id == selector["operation_id"]
                    and row.attachment_id == selector["attachment_id"]
                ),
                None,
            )
        return row if row is not None and row.session == application_session() else None

    @staticmethod
    def projection(row: PackageOperation) -> dict:
        """Show the immutable preview without staging locations or raw fingerprints."""
        return {
            "preview_id": row.token,
            "attachment_id": row.attachment_id,
            "name": row.name,
            "plugin_id": row.plugin_id,
            "version": row.version,
            "previous_version": row.previous_version,
            "action": row.action,
            "expires_at": datetime.fromtimestamp(row.expires_at, UTC).isoformat(),
            "expanded_bytes": row.expanded_bytes,
            "target_candidate_ref": row.target_candidate_ref,
            "trust_ref": row.public_trust_ref,
        }

    def describe(self, payload: dict) -> dict:
        """A missing original stage is unknown, never an instruction to extract again."""
        row = self._find(payload["selector"])
        if row is None:
            return {"found": False, "status": "unknown", "preview": None, "error": ""}
        error = "插件包应用失败，请检查主机插件状态" if row.status == "failed" else ""
        if row.status == "preview":
            try:
                self._unchanged(row)
            except (OSError, ValueError):
                error = "插件包或目标已变化，请取消此预览"
        return {
            "found": True,
            "status": (
                row.status
                if row.status in {"preview", "pending", "failed"}
                else "unknown"
            ),
            "preview": self.projection(row),
            "error": error,
        }

    def _unchanged(self, row: PackageOperation) -> None:
        target = owned_child(
            self.packages.store.workspace / "plugins", row.directory_name
        )
        actual = inspect_package_content(target).fingerprint if target.exists() else ""
        if (
            actual != row.original_fingerprint
            or inspect_package_content(
                self.packages.store.directory(row.token) / "package"
            ).fingerprint
            != row.staged_fingerprint
        ):
            raise ValueError("插件包或目标内容已变化")
        self.packages.store.assert_available(row.plugin_id, except_token=row.token)

    async def handle(self, method: str, payload: dict, *, attempt, **callbacks) -> dict:
        """Only this package owner's lock spans its asynchronous disable-and-journal path."""
        async with self.lock:
            self.packages.management.public.recheck()
            if (
                method in {"plugins.packages.confirm", "plugins.packages.uninstall"}
                and not application_session()
            ):
                raise RuntimeApplyRejected(
                    "plugin_package_unknown", "主应用生命周期不可用，无法接受重启操作"
                )
            if method == "plugins.packages.preview":
                return self.preview(payload)
            if method == "plugins.packages.uninstall":
                return await self.uninstall(payload, attempt, **callbacks)
            selector = payload.get("selector") or {
                "kind": "preview",
                "preview_id": payload["preview_id"],
            }
            row = self._find(selector)
            if row is None:
                if method == "plugins.packages.cancel" and self._was_released(selector):
                    return {"cancelled": True}
                raise RuntimeApplyRejected(
                    "plugin_package_unknown", "插件包准备已不可用"
                )
            if method == "plugins.packages.cancel":
                self.packages.cancel({"token": row.token})
                self.schedule_expiry()
                return {"cancelled": True}
            if method != "plugins.packages.confirm" or not hmac.compare_digest(
                row.public_trust_ref, payload["trust_ref"]
            ):
                raise RuntimeApplyRejected(
                    "plugin_candidate_changed", "插件包信任依据已变化"
                )
            if row.status == "pending":
                raise RuntimeApplyRejected(
                    "plugin_package_unknown", "该预览已被原操作接受，请读取原状态"
                )
            self._unchanged(row)
            # Save the public identity in the same atomic phase transition as pending.
            row.accepted_operation_id = payload["operation_id"]
            row.accepted_fingerprint = self._fingerprint(
                "plugins.packages.confirm", payload
            )
            self.packages.confirm({"token": row.token, "trusted": True}, operation=row)
            self.schedule_expiry()
            return self.accepted(row.plugin_id, payload["operation_id"])

    @staticmethod
    def _fingerprint(method: str, payload: dict) -> str:
        return hashlib.sha256(
            json.dumps(
                [method, payload],
                sort_keys=True,
                ensure_ascii=False,
                separators=(",", ":"),
            ).encode()
        ).hexdigest()

    @staticmethod
    def accepted(plugin_id: str, operation_id: str) -> dict:
        """A pending journal requires a full application relaunch, not a bridge restart."""
        return {
            "operation_id": operation_id,
            "plugin_id": plugin_id,
            "status": "pending",
            "restart_required": True,
        }

    def preview(self, payload: dict) -> dict:
        """Borrow exact prepared ZIP bytes; only the journal owns the extracted copy."""
        fingerprint = self._fingerprint("plugins.packages.preview", payload)
        selector = {
            "kind": "attempt",
            "operation_id": payload["operation_id"],
            "attachment_id": payload["attachment_id"],
        }
        previous = self._find(selector)
        if previous is not None:
            if previous.preview_fingerprint != fingerprint:
                raise RuntimeApplyRejected(
                    "runtime_operation_conflict", "原预览请求已变化"
                )
            return {"preview": self.projection(previous)}
        if self._was_released(selector):
            raise RuntimeApplyRejected(
                "plugin_package_unknown", "原安装包准备已释放，请明确重新选择"
            )
        # A different attachment cannot reuse an existing original preview identity.
        if any(
            row.caller_scope == caller_scope.get()
            and row.preview_operation_id == payload["operation_id"]
            for row in self.packages.store.list()
        ):
            raise RuntimeApplyRejected("runtime_operation_conflict", "原预览请求已变化")
        files = prepared_files.get()
        if files is None:
            raise RuntimeApplyRejected("plugin_package_unknown", "文件准备所有者不可用")
        identifier = payload["attachment_id"]
        scope = caller_scope.get()
        try:
            record = files.uploads.describe(identifier, device_id=scope)
            source = files.role_input(identifier, purpose="plugin_package")
        except ValueError:
            raise RuntimeApplyRejected(
                "plugin_package_unknown", "附件已失效或用途无效"
            ) from None
        if (
            record.get("purpose") != "plugin_package"
            or record.get("role_id")
            or record.get("role_draft_id")
        ):
            raise RuntimeApplyRejected("plugin_package_unknown", "附件用途无效")
        target_ref = payload.get("candidate_ref")
        target = (
            self.packages.management.public.target(target_ref) if target_ref else None
        )
        files.uploads.pin(identifier, device_id=scope, role_id="")
        try:
            row = self.packages.stage(
                source,
                target.candidate_id if target else "",
                metadata={
                    "attachment_id": identifier,
                    "preview_operation_id": payload["operation_id"],
                    "preview_fingerprint": fingerprint,
                    "target_candidate_ref": target_ref,
                    "expires_at": min(
                        time.time() + UPLOAD_TTL_SECONDS,
                        record["created_at"] + UPLOAD_TTL_SECONDS,
                    ),
                },
            )
        finally:
            files.uploads.release(identifier)
        return {"preview": self.projection(row)}

    async def uninstall(self, payload: dict, attempt, **callbacks) -> dict:
        public = self.packages.management.public
        if payload["expected_generation"] != self.packages.management._app.generation:
            raise RuntimeApplyRejected("runtime_generation_conflict", "运行状态已变化")
        row = public.target(payload["candidate_ref"])
        internal_id = "package-disable:" + payload["operation_id"]
        try:
            result = await self.packages.uninstall(
                {
                    "candidate_id": row.candidate_id,
                    "delete_data": payload["delete_data"],
                    "operation_id": internal_id,
                    "expected_generation": payload["expected_generation"],
                    "expected_epoch": payload["expected_epoch"],
                },
                journal_metadata={
                    "caller_scope": caller_scope.get(),
                    "accepted_operation_id": payload["operation_id"],
                    "accepted_fingerprint": self._fingerprint(
                        "plugins.packages.uninstall", payload
                    ),
                    "target_candidate_ref": payload["candidate_ref"],
                },
                **callbacks,
            )
        except Exception:
            receipt = self.packages.management._settings.operation(
                internal_id, PROCESS_EPOCH
            )
            if receipt["found"]:
                attempt.result = public.applied(
                    payload["operation_id"],
                    {**receipt["result"], "changed": True},
                    activation="disabled",
                )
                raise RuntimeApplyError(
                    "plugin_operation_partial", "插件已禁用但卸载未排入重启"
                ) from None
            raise
        return self.accepted(result["plugin_id"], payload["operation_id"])
