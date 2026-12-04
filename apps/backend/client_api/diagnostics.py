"""Bounded immutable diagnostic reports owned by the connected backend process."""

from __future__ import annotations

import asyncio
import hashlib
import json
import time
from copy import deepcopy
from collections import OrderedDict
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from desktop_bridge.operation_context import PROCESS_EPOCH
from desktop_bridge.runtime.apply import RuntimeApplyError, RuntimeApplyRejected
from .contracts.diagnostics import ClientDiagnosticExport
from .contracts.native import NativeFailureReply
from .diagnostic_projection import backend_rows, encode_report, safe_native_rows
from .native_channel import NativeChannelBusy, NativeChannelUnavailable

REPORT_TTL = 30 * 60


@dataclass
class _Report:
    scope: str
    export_id: str
    created: float
    expires: float
    future: asyncio.Future
    result: dict | None = None
    identity: tuple | None = None
    borrowed: int = 0
    withdrawn: bool = False


class ClientDiagnostics:
    """Own report collection, fixed source bytes, scope and balanced copy leases."""

    def __init__(self, bridge) -> None:
        self.bridge = bridge
        self.base = bridge.files.workspace / "private_runtime" / "client-diagnostics"
        self.root = self.base / PROCESS_EPOCH
        self.root.mkdir(parents=True, exist_ok=True)
        self._canonical_root = self.root.resolve()
        if (
            self._canonical_root != self.root
            or not self._canonical_root.is_relative_to(bridge.files.workspace)
        ):
            raise ValueError("诊断报告目录无效")
        self._cleanup_previous_process_reports()
        self._reports: dict[str, _Report] = {}
        self._operations: OrderedDict = OrderedDict()
        self._closed = False
        self._expiry: asyncio.TimerHandle | None = None

    def _cleanup_previous_process_reports(self):
        """Only exact old report artifacts are orphaned after the workspace lock transfers."""
        for directory in self.base.iterdir():
            if (
                directory.name == PROCESS_EPOCH
                or len(directory.name) != 32
                or any(char not in "0123456789abcdef" for char in directory.name)
            ):
                continue
            if (
                directory.is_symlink()
                or directory.is_junction()
                or not directory.is_dir()
            ):
                continue
            if directory.resolve().parent != self.base.resolve():
                raise ValueError("诊断报告目录无效")
            for path in directory.iterdir():
                if (
                    path.suffix != ".json"
                    or len(path.stem) != 32
                    or any(char not in "0123456789abcdef" for char in path.stem)
                ):
                    continue
                if path.is_symlink() or path.resolve().parent != directory.resolve():
                    raise ValueError("诊断报告文件无效")
                try:
                    path.unlink()
                except PermissionError:
                    # A main copy may still have an OS handle after the old
                    # backend died. Do not break current application startup.
                    continue
            if not any(directory.iterdir()):
                directory.rmdir()

    def _path(self, export_id: str) -> Path:
        if len(export_id) != 32 or any(
            char not in "0123456789abcdef" for char in export_id
        ):
            raise FileNotFoundError("诊断报告不可用")
        if self.root.resolve() != self._canonical_root:
            raise FileNotFoundError("诊断报告目录已变化")
        path = self.root / (export_id + ".json")
        if path.is_symlink() or path.resolve().parent != self._canonical_root:
            raise FileNotFoundError("诊断报告不可用")
        return path

    def _current(self, export_id, scope) -> _Report:
        self._expire()
        report = self._reports.get(export_id)
        if (
            report is None
            or report.scope != scope
            or report.withdrawn
            or report.result is None
        ):
            raise FileNotFoundError("诊断报告已过期或不属于当前申请者")
        return report

    def resolve(self, owner: dict, scope: str) -> tuple[Path, str]:
        """Resolve only this exact report; never expose arbitrary private-runtime files."""
        if owner.get("epoch") != PROCESS_EPOCH:
            raise FileNotFoundError("诊断报告所属后端已关闭")
        report = self._current(owner["export_id"], scope)
        path = self._path(report.export_id)
        stat = path.stat()
        if report.identity != (
            stat.st_dev,
            stat.st_ino,
            stat.st_size,
            stat.st_mtime_ns,
        ):
            raise FileNotFoundError("诊断报告已变化")
        return path, f"shiori-diagnostics-{report.export_id[:8]}.json"

    def borrow(self, owner: dict, scope: str):
        """Keep exact immutable bytes until the actual copy's finally releases them."""
        self.resolve(owner, scope)
        report = self._reports[owner["export_id"]]
        report.borrowed += 1
        decremented = False

        def release():
            nonlocal decremented
            if not decremented:
                report.borrowed -= 1
                decremented = True
            if report.withdrawn or report.expires <= time.monotonic():
                self._drop(report)

        return release

    async def handle(self, method, payload, caller):
        scope = caller.receipt_scope
        if method == "diagnostics.operation":
            return self.operation(payload, scope)
        if method == "diagnostics.release":
            self._epoch(payload)
            report = self._reports.get(payload["export_id"])
            if report is not None:
                if report.scope != scope:
                    raise RuntimeApplyRejected(
                        "diagnostic_forbidden", "诊断报告不属于当前申请者"
                    )
                report.withdrawn = True
                self._drop(report)
            return {"released": True}
        if method == "diagnostics.export":
            return await self.export(payload, caller)
        return None

    async def export(self, payload, caller) -> dict:
        self._epoch(payload)
        scope = caller.receipt_scope
        key = (scope, payload["operation_id"])
        fingerprint = hashlib.sha256(
            json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest()
        previous = self._operations.get(key)
        if previous:
            if previous[0] != fingerprint:
                raise RuntimeApplyRejected(
                    "diagnostic_operation_conflict", "操作 ID 已用于其他诊断收集"
                )
            report = self._reports.get(previous[1])
            if report is None or report.withdrawn or report.expires <= time.monotonic():
                raise RuntimeApplyError(
                    "diagnostic_result_unknown", "原诊断报告已不可用，请明确重新收集"
                )
            return deepcopy(await asyncio.shield(report.future))
        self._expire()
        if (
            self._closed
            or len(self._reports) >= 8
            or sum(row.scope == scope for row in self._reports.values()) >= 2
        ):
            raise RuntimeApplyRejected(
                "diagnostic_busy", "诊断报告额度已满，请释放已有报告后重试"
            )
        now = time.monotonic()
        report = _Report(
            scope,
            uuid4().hex,
            now,
            now + REPORT_TTL,
            asyncio.get_running_loop().create_future(),
        )
        self._reports[report.export_id] = report
        self._operations[key] = (fingerprint, report.export_id)
        while len(self._operations) > 64:
            # A live report owns its recovery identity, including while collecting
            # or withdrawn with an outstanding copy. At most eight reports live.
            retired = next(
                item
                for item, (_fingerprint, export_id) in self._operations.items()
                if export_id not in self._reports
            )
            del self._operations[retired]
        self._schedule_expiry()
        try:
            result = await self._collect(report, bool(payload["include_host"]))
            report.future.set_result(result)
            return deepcopy(result)
        except asyncio.CancelledError:
            report.future.cancel()
            report.withdrawn = True
            self._drop(report)
            raise
        except Exception:
            report.withdrawn = True
            failure = RuntimeApplyError(
                "diagnostic_collect_failed", "诊断收集未能完成，请读取原操作状态"
            )
            report.future.set_exception(failure)
            report.future.exception()
            self._drop(report)
            raise failure from None

    async def _collect(self, report: _Report, include_host: bool) -> dict:
        rows = backend_rows(self.bridge)
        truncated = False
        host_status = "omitted"
        summary = self.bridge.native_parent.summary()
        if include_host:
            host_status = "unavailable"
            if summary and "diagnostics.collect" in summary.capabilities:
                try:
                    connection = self.bridge.native_parent.require_target(
                        summary.host_ref, summary.host_epoch
                    )
                    reply = await self.bridge.native_parent.request(
                        connection, "diagnostics.collect", {}
                    )
                    if not isinstance(reply, NativeFailureReply):
                        fragment, dropped = safe_native_rows(reply.result.rows)
                        rows.extend(fragment)
                        truncated = dropped or reply.result.truncated
                        host_status = "included"
                except (NativeChannelUnavailable, NativeChannelBusy):
                    pass
        if report.withdrawn or self._closed:
            raise RuntimeApplyError("diagnostic_unavailable", "诊断申请者已失效")
        created = datetime.now(UTC)
        expires = datetime.fromtimestamp(
            created.timestamp() + max(0, report.expires - time.monotonic()), UTC
        )
        data, truncated = encode_report(
            {
                "format": "shiori-diagnostics-v1",
                "export_id": report.export_id,
                "epoch": PROCESS_EPOCH,
                "created_at": created.isoformat(),
                "host_status": host_status,
            },
            rows,
            truncated=truncated,
        )
        path = self._path(report.export_id)
        with path.open("xb") as output:
            output.write(data)
        stat = path.stat()
        report.identity = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns)
        report.result = {}
        ref = self.bridge.files.resources.sign(
            {
                "kind": "diagnostic",
                "export_id": report.export_id,
                "epoch": PROCESS_EPOCH,
            }
        )
        resource = self.bridge.files.resources.describe(ref, report.scope)
        result = ClientDiagnosticExport(
            export_id=report.export_id,
            epoch=PROCESS_EPOCH,
            created_at=created.isoformat(),
            expires_at=expires.isoformat(),
            truncated=truncated,
            resource=resource,
            host_status=host_status,
        ).model_dump()
        report.result = result
        return result

    def operation(self, payload, scope):
        self._expire()
        previous = (
            self._operations.get((scope, payload["operation_id"]))
            if payload["expected_epoch"] == PROCESS_EPOCH
            else None
        )
        report = self._reports.get(previous[1]) if previous else None
        result = (
            report.result
            if report
            and not report.withdrawn
            and report.future.done()
            and not report.future.cancelled()
            else None
        )
        return {
            "found": result is not None,
            "operation_id": payload["operation_id"],
            "epoch": PROCESS_EPOCH,
            "result": deepcopy(result),
        }

    @staticmethod
    def _epoch(payload):
        if payload["expected_epoch"] != PROCESS_EPOCH:
            raise RuntimeApplyRejected(
                "diagnostic_epoch_conflict", "后端已重新启动，原报告不可用"
            )

    def invalidate_scope(self, scope: str) -> None:
        """Withdraw new reads without unlinking a report held by an active copy."""
        for report in tuple(self._reports.values()):
            if report.scope == scope:
                report.withdrawn = True
                self._drop(report)

    def _drop(self, report):
        if report.borrowed or not report.future.done() and report.identity is None:
            return
        self._path(report.export_id).unlink(missing_ok=True)
        self._reports.pop(report.export_id, None)

    def _expire(self):
        now = time.monotonic()
        for report in tuple(self._reports.values()):
            if report.expires <= now:
                report.withdrawn = True
                self._drop(report)
        self._schedule_expiry()

    def _schedule_expiry(self):
        if self._expiry is not None:
            self._expiry.cancel()
        current = [
            report.expires for report in self._reports.values() if not report.withdrawn
        ]
        self._expiry = (
            asyncio.get_running_loop().call_later(
                max(0, min(current) - time.monotonic()), self._expire
            )
            if current and not self._closed
            else None
        )

    async def aclose(self):
        self._closed = True
        if self._expiry is not None:
            self._expiry.cancel()
        for report in tuple(self._reports.values()):
            report.withdrawn = True
            self._drop(report)
