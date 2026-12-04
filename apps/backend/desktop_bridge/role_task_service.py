from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING, Any
from desktop_bridge.operation_context import PROCESS_EPOCH
from uuid import uuid4
import hashlib

from shiori_sdk.core.memory_optimizer import MEMORY_OPTIMIZER, MemoryOptimizer

if TYPE_CHECKING:
    from agent.plugin_host import PluginKernel


def memory_optimizer_getter(
    plugin_manager: PluginKernel | None,
) -> Callable[[], MemoryOptimizer | None]:
    """Reads ``MEMORY_OPTIMIZER`` live, so the plugin's enable state applies at once."""
    if plugin_manager is None:
        return lambda: None
    return lambda: plugin_manager.kernel.get(MEMORY_OPTIMIZER)


class RoleTaskService:
    """Builds and mutates the desktop read model for role-owned tasks.

    Background (subagent) and memory maintenance tasks only; the schedule
    plugin lists and edits scheduled jobs in its own block of the panel.
    Memory maintenance is the ``memory_optimizer`` plugin's running role,
    read through ``memory_optimizer`` (``None`` while the plugin is off).
    """

    def __init__(
        self,
        *,
        subagent_manager: Any | None,
        memory_optimizer: Callable[[], MemoryOptimizer | None],
        session_key_for_role: Callable[[str], str],
        generation: str = "single",
    ) -> None:
        self._generation = generation
        self._provider_id = uuid4().hex
        self._last_provider = None
        self._subagent_manager = subagent_manager
        self._memory_optimizer = memory_optimizer
        self._session_key_for_role = session_key_for_role

    def memory_provider(self):
        """The real active provider, used only for cross-generation identity."""
        return self._memory_optimizer()

    async def cancel_ref(self, role_id: str, task_ref: dict) -> str:
        """Check exact origin/start against the original manager immediately before cancel."""
        if (
            task_ref.get("epoch") != PROCESS_EPOCH
            or task_ref.get("generation") != self._generation
        ):
            raise ValueError("任务身份无效")
        current = next(
            (
                row
                for row in self._list_subagent_tasks(role_id)
                if row["task_ref"] == task_ref
            ),
            None,
        )
        if current is None:
            return "no_longer_running"
        return (
            "cancellation_requested"
            if await self._subagent_manager.cancel(task_ref["id"])
            else "no_longer_running"
        )

    def list_tasks(self, role_id: str) -> list[dict[str, object]]:
        """Returns the current task snapshot owned by one role."""
        tasks = [
            *self._list_subagent_tasks(role_id),
            *self._list_memory_tasks(role_id),
        ]
        return sorted(
            tasks,
            key=lambda task: (
                str(task.get("created_at") or ""),
                str(task.get("id") or ""),
            ),
        )

    def _list_subagent_tasks(self, role_id: str) -> list[dict[str, object]]:
        manager = self._subagent_manager
        if manager is None:
            return []
        role_session_key = self._session_key_for_role(role_id)
        return [
            {
                "id": str(job["job_id"]),
                "role_id": role_id,
                "kind": "subagent",
                "status": str(job.get("status") or "running"),
                "label": str(job["label"]),
                "detail": str(job["task"]),
                "created_at": str(job["started_at"]),
                "cancellable": True,
                "task_ref": {
                    "kind": "subagent",
                    "epoch": PROCESS_EPOCH,
                    "generation": self._generation,
                    "id": str(job["job_id"]),
                    "started_at": str(job["started_at"]),
                },
            }
            for job in manager.list_running_jobs()
            if str(job.get("origin_chat_id") or "") == role_session_key
        ]

    def _list_memory_tasks(self, role_id: str) -> list[dict[str, object]]:
        optimizer = self._memory_optimizer()
        if optimizer is not self._last_provider:
            self._last_provider = optimizer
            self._provider_id = uuid4().hex
        run = optimizer.active_run() if optimizer is not None else None
        if run is None or run.role_id != role_id:
            return []
        return [
            {
                "id": f"memory-optimizer:{role_id}",
                "role_id": role_id,
                "kind": "memory_maintenance",
                "status": "running",
                "label": "记忆维护",
                "detail": "整理角色记忆与自我认知",
                "created_at": run.started_at.isoformat(),
                "cancellable": False,
                "task_ref": {
                    "kind": "memory_maintenance",
                    "epoch": PROCESS_EPOCH,
                    "provider_id": self._provider_id,
                    "run_id": hashlib.sha256(
                        (self._provider_id + run.started_at.isoformat()).encode()
                    ).hexdigest(),
                    "started_at": run.started_at.isoformat(),
                },
            }
        ]
