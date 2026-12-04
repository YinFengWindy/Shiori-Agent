"""Compose read-only snapshots from actual work owners; no admission or activity ledger."""

from .contracts.instance import ClientActivityItem, ClientActivitySnapshot

_TRANSACTIONS = frozenset(
    {
        "runtime.apply",
        "settings.apply",
        "plugin.config.set",
        "plugin.config.patchLocal",
        "plugin.config.patch",
        "plugins.setEnabled",
        "plugins.enable",
        "plugins.trust",
        "plugins.trust.confirm",
        "plugins.uninstall",
        "plugins.install.preview",
        "plugins.install.confirm",
        "plugins.install.cancel",
        "plugins.packages.preview",
        "plugins.packages.confirm",
        "plugins.packages.cancel",
        "plugins.packages.uninstall",
        "remote.configure",
        "remote.devices.revoke",
        "diagnostics.export",
    }
)


def read_instance_activity(bridge, revision_for) -> ClientActivitySnapshot:
    """Synchronously sample retained generations and accepted work without touching content."""
    service = bridge.service
    app = getattr(service, "app", None)
    items = {}

    def add(kind, identity, *, role_id=None, state="running", count=1):
        opaque = revision_for("activity_identity", [kind, identity])
        items[(kind, opaque)] = ClientActivityItem.model_validate(
            {
                "kind": kind,
                "identity": opaque,
                "role_id": role_id,
                "state": state,
                "count": count,
            }
        )

    for identity, method, state in bridge._dispatcher.activity_snapshot():
        if method in _TRANSACTIONS:
            add("transaction", identity, state=state)
    if app is None:
        return ClientActivitySnapshot(
            revision=revision_for("activity", []), items=list(items.values())
        )
    for entry in service._entries:
        for (
            turn_id,
            session_key,
            state,
        ) in entry.service.chat_service.activity_snapshot():
            add(
                "turn",
                [entry.lease.generation, turn_id],
                role_id=_role(session_key),
                state=state,
            )
    if app.bus is not None:
        revision, count = app.bus.inbound_activity_snapshot()
        if count:
            add("queued_input", ["bus", revision], state="queued", count=count)
    for identity, role_id, state in app._dispatcher.activity_snapshot():
        if state == "queued":
            add("queued_input", ["dispatcher", identity], role_id=role_id, state=state)
    seen_turns = set()
    seen_roles = set()
    for generation in app.retained_generations:
        core = generation.core
        for task, started, session_key, role_id in core.loop.activity_snapshot():
            # Tracked turns are shared across generations; they must not multiply.
            key = (task, started)
            if key in seen_turns:
                continue
            seen_turns.add(key)
            # Desktop ownership above also includes finishing predecessors.
            if not session_key.startswith("role:"):
                add("turn", key, role_id=role_id or _role(session_key))
        for (
            role_id,
            identity,
            claims,
            active,
            tasks,
        ) in core.role_runtime_registry.activity_snapshot():
            if identity in seen_roles:
                continue
            seen_roles.add(identity)
            # This is a role arbitration summary, not a count of distinct turns.
            add(
                "role_work",
                [identity, tasks, claims, active],
                role_id=role_id,
                state="running" if active else "queued",
                count=claims,
            )
        maintenance = core.memory_runtime.markdown.maintenance
        for task, session_key, queued in maintenance.activity_snapshot():
            add(
                "markdown",
                [generation.generation, task],
                role_id=_role(session_key),
                count=1 + queued,
            )
        for (
            task,
            thread_id,
            queued,
        ) in maintenance.listening_trigger.activity_snapshot():
            add(
                "listening",
                [generation.generation, task, thread_id],
                count=1 + int(queued),
            )
    for role in bridge.role_store.list_roles():
        # The established task owner deduplicates actual process optimizer runs
        # and preserves distinct providers. Provider failures propagate, not idle.
        for task in service.role_tasks.list_tasks(role.id):
            add(
                "subagent" if task["kind"] == "subagent" else "optimizer",
                task["task_ref"],
                role_id=role.id,
            )
    for operation in service.plugin_management.packages.store.list():
        if operation.status == "pending":
            add("pending_package", operation.token, state="pending")
    ordered = sorted(items.values(), key=lambda item: (item.kind, item.identity))
    revision = revision_for("activity", [item.model_dump() for item in ordered])
    return ClientActivitySnapshot(revision=revision, items=ordered)


def _role(session_key: str) -> str | None:
    return (
        session_key.removeprefix("role:") if session_key.startswith("role:") else None
    )
