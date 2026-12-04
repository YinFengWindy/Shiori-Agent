"""Exact retained manager cancellation and shared optimizer identity."""

from contextlib import asynccontextmanager, nullcontext
from datetime import datetime, timezone
from types import SimpleNamespace
from desktop_bridge.runtime.role_tasks import RuntimeRoleTasks


class Manager:
    def __init__(self, start):
        self.jobs = [
            {
                "job_id": "same",
                "origin_chat_id": "role:mira",
                "label": "job",
                "task": "work",
                "started_at": start,
            }
        ]
        self.cancelled = []

    def list_running_jobs(self):
        return self.jobs

    async def cancel(self, key):
        self.cancelled.append(key)
        self.jobs = []
        return True


class Generation:
    def __init__(self, number, manager, optimizer):
        self.generation = number
        self.acquired = 0
        self.core = SimpleNamespace(
            tools=SimpleNamespace(get_tool=lambda _: SimpleNamespace(manager=manager)),
            plugin_manager=SimpleNamespace(
                kernel=SimpleNamespace(get=lambda _: optimizer)
            ),
        )

    @asynccontextmanager
    async def acquire(self):
        self.acquired += 1
        yield self


async def test_exact_origin_cancel_never_falls_through_and_shared_optimizer_is_deduplicated(
    monkeypatch,
):
    monkeypatch.setattr(
        "desktop_bridge.runtime.role_tasks.bind_runtime", lambda _: nullcontext()
    )
    run = SimpleNamespace(role_id="mira", started_at=datetime.now(timezone.utc))
    provider = SimpleNamespace(active_run=lambda: run)
    old, new = Manager("first"), Manager("second")
    generations = [Generation(1, old, provider), Generation(2, new, provider)]
    owner = RuntimeRoleTasks(
        SimpleNamespace(retained_generations=generations),
        SimpleNamespace(get_role=lambda _: object()),
    )
    rows = owner.list_tasks("mira")
    assert len(rows) == 3
    ref = next(row["task_ref"] for row in rows if row["created_at"] == "first")
    result = await owner.cancel_task("mira", ref)
    assert result["status"] == "cancellation_requested"
    assert (
        old.cancelled == ["same"]
        and new.cancelled == []
        and generations[0].acquired == 1
    )
    result = await owner.cancel_task("mira", ref)
    assert result["status"] == "no_longer_running" and new.cancelled == []
    other = SimpleNamespace(active_run=lambda: run)
    generations[1].core.plugin_manager.kernel.get = lambda _: other
    assert (
        len(
            [
                row
                for row in owner.list_tasks("mira")
                if row["kind"] == "memory_maintenance"
            ]
        )
        == 2
    )
