"""Main-lifetime copy leases with a finite sequence window, independent of sockets."""

from dataclasses import dataclass
from typing import Any

from desktop_bridge.operation_context import PROCESS_EPOCH


@dataclass
class _Entry:
    identity: str
    owner: tuple[str, str, str]
    ref: str | None
    borrow: Any = None


class MainResourceLeases:
    """A late unknown acquire below the floor is rejected; active copies are never evicted."""

    def __init__(self, resources, native_parent) -> None:
        self.resources = resources
        self.native_parent = native_parent
        self._high = 0
        self._recent: dict[int, _Entry] = {}
        self._active: dict[int, _Entry] = {}
        self._closed = False

    def _owner(self, caller, payload):
        if payload["expected_epoch"] != PROCESS_EPOCH:
            raise ValueError("资源所属后端已关闭")
        if caller.authority != "local_owner" or caller.connection_id is None:
            raise ValueError("仅已认证 Windows 主进程可持有资源租约")
        connection = self.native_parent.require_connection(caller.connection_id)
        return (
            caller.receipt_scope,
            connection.identity.host_ref,
            connection.identity.host_epoch,
        )

    def _record(self, sequence, entry):
        self._high = max(self._high, sequence)
        self._recent[sequence] = entry
        for old in tuple(self._recent):
            if old <= self._high - 64:
                self._recent.pop(old)

    def handle(self, method, payload, caller):
        """Only two main-only formal operations exist; no generic resource command bus."""
        if method not in {"resources.borrowLocal", "resources.releaseLocal"}:
            return None
        owner = self._owner(caller, payload)
        identity = payload["lease_id"]
        sequence = int(identity.split(":", 1)[0])
        entry = self._active.get(sequence) or self._recent.get(sequence)
        if entry is not None and (entry.identity != identity or entry.owner != owner):
            raise ValueError("资源租约身份冲突")
        if method == "resources.releaseLocal":
            if sequence in self._active:
                entry.borrow.release()
                self._active.pop(sequence)
                entry.borrow = None
                self._record(sequence, entry)
            elif sequence > self._high - 64:
                self._record(sequence, entry or _Entry(identity, owner, None))
            return {"released": True}
        ref = payload["ref"]
        if entry is not None:
            if entry.ref != ref or sequence not in self._active:
                raise ValueError("资源租约已结束或引用已变化")
            return {
                "lease_id": identity,
                "resource": entry.borrow.resource.model_dump(),
            }
        if self._closed or sequence <= self._high - 64 or len(self._active) >= 64:
            raise ValueError("资源租约已超出有效窗口或数量限制")
        # Reserve the identity before acquisition. A failed borrow is terminal,
        # so a later replay cannot acquire different bytes under that attempt.
        entry = _Entry(identity, owner, ref)
        self._record(sequence, entry)
        entry.borrow = self.resources.borrow(ref, caller.receipt_scope)
        self._active[sequence] = entry
        return {"lease_id": identity, "resource": entry.borrow.resource.model_dump()}

    async def aclose(self):
        """Process teardown ends ownership; socket replacement deliberately does not."""
        self._closed = True
        failures = []
        for sequence, entry in tuple(self._active.items()):
            try:
                entry.borrow.release()
            except Exception as error:
                failures.append(error)
            else:
                self._active.pop(sequence)
        if failures:
            raise ExceptionGroup("资源租约清理失败", failures)
