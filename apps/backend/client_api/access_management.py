"""Authenticated public management of the existing process remote-access owner."""

from __future__ import annotations

import asyncio
import copy
import hashlib
import json
from collections import OrderedDict
from uuid import uuid4

from desktop_bridge.operation_context import PROCESS_EPOCH
from desktop_bridge.runtime.apply import RuntimeApplyError, RuntimeApplyRejected

REMOTE_METHODS = frozenset(
    {
        "remote.status",
        "remote.configure",
        "remote.pairing.create",
        "remote.devices.revoke",
        "remote.check",
        "remote.operation",
    }
)


class RemoteAccessManagement:
    """Public intent/memo only; persistence and mutation locking remain on the controller."""

    def __init__(self, owner, emit_event=None) -> None:
        self.owner = owner
        self.revision = uuid4().hex
        self._emit_event = emit_event
        self._results: OrderedDict = OrderedDict()
        self._probes: dict[str, asyncio.Task] = {}
        self._events: set[asyncio.Task] = set()

    def status(self, caller) -> dict:
        return {
            **self.owner.status(),
            "epoch": PROCESS_EPOCH,
            "revision": self.revision,
            "current_device_id": caller.device_id,
        }

    def bind_events(self, emit_event) -> None:
        """Attach the real stable bridge publication owner during process assembly."""
        self._emit_event = emit_event

    def changed(self, reason: str) -> None:
        """Only committed state changes advance configuration/device revision."""
        self.revision = uuid4().hex
        self.emit(
            "remote.updated",
            {
                "epoch": PROCESS_EPOCH,
                "revision": self.revision,
                "reason": reason,
            },
        )

    def emit(self, method: str, payload: dict) -> None:
        """Own safe invalidation delivery independently of an initiating socket."""
        if self._emit_event is None:
            return
        task = asyncio.create_task(
            self._emit_event(
                {
                    "id": uuid4().hex,
                    "type": "event",
                    "method": method,
                    "payload": payload,
                }
            )
        )
        self._events.add(task)
        task.add_done_callback(self._finished)

    def _finished(self, task):
        self._events.discard(task)
        if not task.cancelled():
            # The event owner already isolates transports; observe failures so
            # losing delivery never rewrites a committed operation result.
            task.exception()

    async def handle(self, method: str, payload: dict, caller) -> dict | None:
        if method not in REMOTE_METHODS:
            return None
        caller.recheck()
        if method == "remote.status":
            return self.status(caller)
        if method == "remote.operation":
            found = (
                self._results.get((caller.receipt_scope, payload["operation_id"]))
                if payload["expected_epoch"] == PROCESS_EPOCH
                else None
            )
            return {
                "found": found is not None,
                "operation_id": payload["operation_id"],
                "epoch": PROCESS_EPOCH,
                "result": copy.deepcopy(found[2]) if found else None,
            }
        if method == "remote.check":
            return await self._check(payload)
        async with self.owner._lock:
            caller.recheck()
            operation_id = payload["operation_id"]
            fingerprint = hashlib.sha256(
                json.dumps(
                    {"method": method, "payload": payload},
                    sort_keys=True,
                    ensure_ascii=False,
                    separators=(",", ":"),
                    allow_nan=False,
                ).encode()
            ).hexdigest()
            key = (caller.receipt_scope, operation_id)
            previous = self._results.get(key)
            if previous is not None:
                if previous[0] != fingerprint:
                    raise RuntimeApplyRejected(
                        "remote_operation_conflict", "操作 ID 已用于其他接入修改"
                    )
                if method == "remote.pairing.create":
                    raise RuntimeApplyError(
                        "remote_pairing_unavailable",
                        "配对信息仅在创建时显示，请明确重新生成",
                    )
                return copy.deepcopy(previous[2])
            self._require_epoch(payload)
            if self.owner._storage_failed:
                raise RuntimeApplyRejected(
                    "remote_storage_failed", "接入配置不可用，请在电脑端检查"
                )
            try:
                if method == "remote.configure":
                    if payload["expected_revision"] != self.revision:
                        raise RuntimeApplyRejected(
                            "remote_revision_conflict", "接入配置已变化，请重新读取"
                        )
                    patch = payload["patch"]
                    merged = {
                        key: self.owner._state[key]
                        for key in ("enabled", "public_origin", "port")
                    }
                    merged.update(patch)
                    await self.owner._configure(merged, deferred=True)
                    response = self._applied(operation_id)
                elif method == "remote.devices.revoke":
                    self.owner.revoke(payload["device_id"])
                    response = self._applied(
                        operation_id, device_id=payload["device_id"]
                    )
                else:
                    response = self.owner.create_pairing()
                receipt = (
                    self._applied(operation_id)
                    if method == "remote.pairing.create"
                    else response
                )
                self._results[key] = (fingerprint, method, copy.deepcopy(receipt))
                while len(self._results) > 64:
                    self._results.popitem(last=False)
                return response
            except RuntimeApplyError:
                raise
            except (ValueError, OSError):
                # Persistence failure withdraws old authority in the actual owner.
                # Never return store paths, supplied origin secrets or raw errors.
                raise RuntimeApplyError(
                    "remote_apply_failed", "接入修改未能完成，请重新读取状态"
                ) from None

    def _applied(self, operation_id, *, device_id=None):
        status = self.owner.status()
        return {
            "operation_id": operation_id,
            "epoch": PROCESS_EPOCH,
            "revision": self.revision,
            "applied": True,
            "listener_state": status["listener_state"],
            "error": status["error"],
            "device_id": device_id,
        }

    @staticmethod
    def _require_epoch(payload):
        if payload["expected_epoch"] != PROCESS_EPOCH:
            raise RuntimeApplyRejected(
                "remote_epoch_conflict", "后端已重新启动，请重新读取接入状态"
            )

    async def _check(self, payload):
        self._require_epoch(payload)
        revision = payload["expected_revision"]
        if revision != self.revision:
            raise RuntimeApplyRejected(
                "remote_revision_conflict", "接入配置已变化，请重新读取"
            )
        probe = self._probes.get(revision)
        if probe is None:
            if len(self._probes) >= 4:
                raise RuntimeApplyRejected("remote_busy", "连接检查繁忙，请稍后重试")
            probe = asyncio.create_task(self.owner.check_connection())
            self._probes[revision] = probe
            probe.add_done_callback(lambda task: self._probe_finished(revision, task))
        result = await asyncio.shield(probe)
        return {
            **result,
            "ok": result["ok"] and self.revision == revision,
            "epoch": PROCESS_EPOCH,
            "revision": revision,
            "attempt_id": payload["attempt_id"],
        }

    def _probe_finished(self, revision, task):
        if self._probes.get(revision) is task:
            self._probes.pop(revision, None)
        if not task.cancelled():
            task.exception()

    async def aclose(self):
        for task in self._probes.values():
            task.cancel()
        await asyncio.gather(
            *self._probes.values(), *self._events, return_exceptions=True
        )
