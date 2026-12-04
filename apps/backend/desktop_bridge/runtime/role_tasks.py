"""Task visibility and cancellation through the exact retained runtime owner."""

import hashlib
from uuid import uuid4
from core.roles.errors import RoleNotFoundError
from core.common.runtime_scope import bind_runtime
from desktop_bridge.role_task_service import RoleTaskService, memory_optimizer_getter
from desktop_bridge.operation_context import PROCESS_EPOCH


class RuntimeRoleTasks:
    """No task ledger: read retained owners and pin only the selected cancellation."""

    def __init__(self, app, roles) -> None:
        self._app = app
        self._roles = roles
        self._providers = []

    def _sources(self):
        for generation in self._app.retained_generations:
            core = generation.core
            spawn = core.tools.get_tool("spawn")
            provider = memory_optimizer_getter(core.plugin_manager)()
            yield generation, RoleTaskService(
                subagent_manager=spawn.manager if spawn is not None else None,
                memory_optimizer=lambda provider=provider: provider,
                session_key_for_role=lambda role_id: f"role:{role_id}",
                generation=str(generation.generation),
            )

    def list_tasks(self, role_id: str):
        """Deduplicate the same process optimizer/run, preserving distinct providers."""
        if self._roles.get_role(role_id) is None:
            raise RoleNotFoundError(role_id)
        tasks = []
        providers = []
        seen = set()
        for _, source in self._sources():
            provider = source.memory_provider()
            provider_id = None
            if provider is not None:
                provider_id = (
                    next(
                        (key for item, key in self._providers if item is provider), None
                    )
                    or uuid4().hex
                )
                providers.append((provider, provider_id))
                # Reuse within this same read as well as between refreshes.
                if not any(item is provider for item, _ in self._providers):
                    self._providers.append((provider, provider_id))
            for task in source.list_tasks(role_id):
                if task["kind"] == "memory_maintenance":
                    key = (provider_id, task["created_at"], role_id)
                    if key in seen:
                        continue
                    seen.add(key)
                    task["task_ref"] = {
                        "kind": "memory_maintenance",
                        "epoch": PROCESS_EPOCH,
                        "provider_id": provider_id,
                        "run_id": hashlib.sha256(repr(key).encode()).hexdigest(),
                        "started_at": task["created_at"],
                    }
                tasks.append(task)
        self._providers = providers
        return sorted(tasks, key=lambda row: (row["created_at"], row["id"]))

    async def cancel_task(self, role_id: str, task_ref: dict):
        """A stale task can never cancel a successor carrying the same job id."""
        self.list_tasks(role_id)
        if task_ref.get("kind") != "subagent" or task_ref.get("epoch") != PROCESS_EPOCH:
            raise ValueError("任务身份无效")
        status = "no_longer_running"
        for generation, source in self._sources():
            if str(generation.generation) != task_ref.get("generation"):
                continue
            try:
                lease = generation.acquire()
            except RuntimeError:
                break
            async with lease:
                with bind_runtime(lease):
                    status = await source.cancel_ref(role_id, task_ref)
            break
        return {
            "status": status,
            "task_ref": task_ref,
            "tasks": self.list_tasks(role_id),
        }
