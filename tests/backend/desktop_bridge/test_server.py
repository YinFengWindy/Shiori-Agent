"""Connections never own shared mutations, accepted turns, or other writers."""

import asyncio
import json
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest
from desktop_bridge.chat_service import ChatTurnBusyError


def completed_event(request_id, session_key, turn_id, reply=""):
    """A conforming terminal event for controlled, provider-free test turns."""
    return {
        "id": request_id,
        "type": "event",
        "method": "chat.done",
        "payload": {
            "session_key": session_key,
            "turn_id": turn_id,
            "role_id": session_key.removeprefix("role:"),
            "reply": reply,
            "thinking": None,
            "tools_used": [],
            "total_tokens": None,
            "thinking_duration_ms": None,
        },
    }


async def test_durable_operation_retries_do_not_restart_tools_or_restore_undone_messages(
    local_bridge, monkeypatch, tmp_path
):
    """A lost response must not repeat effects, even across concurrent retries."""
    service = local_bridge.service._current.service
    monkeypatch.setattr(service, "model_resolver", None)
    release = asyncio.Event()
    started = asyncio.Event()
    artifact = tmp_path / "tool-effects.txt"

    async def turn(*, emit_event, request_id, **_kwargs):
        with artifact.open("a", encoding="utf-8") as file:
            file.write("executed\n")
        started.set()
        await release.wait()
        await emit_event(
            completed_event(request_id, _kwargs["session_key"], _kwargs["turn_id"])
        )

    monkeypatch.setattr(service.chat_service, "run_chat_turn", turn)
    created = await local_bridge.invoke(
        {
            "id": "create",
            "method": "roles.create",
            "payload": {"role_id": "mira", "name": "Mira", "system_prompt": "test"},
        }
    )
    assert created.error is None
    payload = {
        "role_id": "mira",
        "content": "hello",
        "operation_id": "stable",
        "turn_id": "original",
    }

    async def send(**changes):
        return await local_bridge.invoke(
            {"id": "request", "method": "chat.send", "payload": {**payload, **changes}},
            caller_scope="device:phone",
        )

    first, duplicate = await asyncio.gather(send(), send(turn_id="retry-id"))
    assert first.error is None and duplicate.error is None
    assert first.payload["message"]["id"] == duplicate.payload["message"]["id"]
    assert duplicate.payload["turn_id"] == "original"
    await asyncio.wait_for(started.wait(), 2)
    assert artifact.read_text(encoding="utf-8") == "executed\n"
    store = service.session_manager._store
    assert store.count_messages("role:mira") == 1
    conflict = await send(content="changed")
    assert conflict.error is not None
    hidden = await local_bridge.invoke(
        {
            "id": "query",
            "method": "chat.operation",
            "payload": {"role_id": "mira", "operation_id": "stable"},
        },
        caller_scope="device:other",
    )
    assert hidden.payload == {"found": False, "operation_id": "stable"}
    release.set()
    await service.chat_service._tasks_by_session["role:mira"].task
    before = store.session_revision("role:mira")
    assert store.delete_message(first.payload["message"]["id"])
    retry = await send()
    assert retry.error is None and retry.payload["message"] is None
    assert retry.payload["status"] == "completed"
    assert store.count_messages("role:mira") == 0
    assert store.session_revision("role:mira") > before
    snapshot = await local_bridge.invoke(
        {"id": "sync", "method": "session.sync", "payload": {"role_id": "mira"}}
    )
    assert snapshot.error is None
    assert snapshot.payload["page"]["messages"] == []
    assert snapshot.payload["revision"] == snapshot.payload["page"]["revision"]
    assert artifact.read_text(encoding="utf-8") == "executed\n"


async def test_receipt_does_not_bind_to_a_recreated_roles_new_message(
    local_bridge, monkeypatch
):
    """Role deletion may reset seq, but cannot reuse a prior acceptance identity."""
    service = local_bridge.service._current.service
    monkeypatch.setattr(service, "model_resolver", None)

    async def finished_turn(**_kwargs):
        return None

    monkeypatch.setattr(service.chat_service, "run_chat_turn", finished_turn)

    async def invoke(method, **payload):
        result = await local_bridge.invoke(
            {"id": "request", "method": method, "payload": payload},
            caller_scope="device:phone",
        )
        assert result.error is None
        return result.payload

    role = {"role_id": "mira", "name": "Mira", "system_prompt": "test"}
    await invoke("roles.create", **role)
    old = {"role_id": "mira", "content": "old", "operation_id": "old", "turn_id": "old"}
    first = await invoke("chat.send", **old)
    await asyncio.gather(*(turn.task for turn in service.chat_service._turns))
    await invoke("roles.delete", role_id="mira")
    await invoke("roles.create", **role)
    second = await invoke(
        "chat.send", role_id="mira", content="new", operation_id="new", turn_id="new"
    )
    await asyncio.gather(*(turn.task for turn in service.chat_service._turns))
    assert first["message"]["id"] == second["message"]["id"]
    replay = await invoke("chat.send", **old)
    assert replay["message"] is None
    assert service.session_manager._store.count_messages("role:mira") == 1


async def test_receipt_storage_failure_still_publishes_the_turn_terminal(
    local_bridge, monkeypatch
):
    """A failed receipt write must not strand clients in the sending state."""
    import sqlite3

    service = local_bridge.service._current.service
    monkeypatch.setattr(service, "model_resolver", None)
    release = asyncio.Event()
    events = []

    async def turn(*, emit_event, request_id, **_kwargs):
        await release.wait()
        await emit_event(
            completed_event(request_id, _kwargs["session_key"], _kwargs["turn_id"])
        )

    async def receive(event):
        events.append(event)

    monkeypatch.setattr(service.chat_service, "run_chat_turn", turn)
    service.add_event_listener(receive)
    created = await local_bridge.invoke(
        {
            "id": "create",
            "method": "roles.create",
            "payload": {"role_id": "mira", "name": "Mira", "system_prompt": "test"},
        }
    )
    assert created.error is None
    sent = await local_bridge.invoke(
        {
            "id": "send",
            "method": "chat.send",
            "payload": {"role_id": "mira", "content": "hello", "operation_id": "op"},
        }
    )
    assert sent.error is None
    task = service.chat_service._tasks_by_session["role:mira"].task
    store = service.session_manager._store
    store._conn.execute("PRAGMA query_only=ON")
    try:
        release.set()
        with pytest.raises(sqlite3.OperationalError):
            await task
        assert any(event["method"] == "chat.done" for event in events)
        assert not service.chat_service.is_busy("role:mira")
    finally:
        store._conn.execute("PRAGMA query_only=OFF")


@pytest.mark.parametrize(
    ("failure", "code"),
    [(ValueError, "invalid_request"), (ChatTurnBusyError, "chat_busy")],
)
async def test_receipt_committed_before_failed_runtime_effect_is_not_reexecuted_after_restart(
    local_bridge, monkeypatch, failure, code
):
    """The commit/start crash window is explicit, never permission to repeat work."""
    from desktop_bridge import chat_operations
    from session.store import SessionStore

    service = local_bridge.service._current.service
    monkeypatch.setattr(service, "model_resolver", None)
    created = await local_bridge.invoke(
        {
            "id": "create",
            "method": "roles.create",
            "payload": {"role_id": "mira", "name": "Mira", "system_prompt": "test"},
        }
    )
    assert created.error is None

    async def fail_effect(*args, **kwargs):
        raise failure("controlled failure after durable acceptance")

    monkeypatch.setattr(
        service.app_service, "_apply_post_persist_runtime_effects", fail_effect
    )
    request = {
        "id": "send",
        "method": "chat.send",
        "payload": {
            "role_id": "mira",
            "content": "committed",
            "operation_id": "durable",
            "turn_id": "turn",
        },
    }
    failed = await local_bridge.invoke(request, caller_scope="device:phone")
    assert failed.error is not None
    assert failed.error.code == code
    assert "request_outcome" not in failed.error.details
    store = service.session_manager._store
    reopened = SessionStore(store.db_path)
    try:
        receipt = reopened.chat_operation("device:phone", "durable")
        assert receipt is not None
        assert reopened.get_message(receipt["message_id"])["content"] == "committed"
        assert receipt["status"] == "interrupted"
    finally:
        reopened.close()
    original_handle = local_bridge.service.handle

    async def fail_lookup(candidate, **kwargs):
        if candidate["method"] == "chat.operation":
            raise ValueError("controlled receipt lookup failure")
        return await original_handle(candidate, **kwargs)

    with monkeypatch.context() as lookup_failure:
        lookup_failure.setattr(local_bridge.service, "handle", fail_lookup)
        unresolved = await local_bridge.invoke(request, caller_scope="device:phone")
    assert unresolved.error is not None
    assert "request_outcome" not in unresolved.error.details
    monkeypatch.setattr(chat_operations, "PROCESS_EPOCH", "next-process")
    repeated = await local_bridge.invoke(request, caller_scope="device:phone")
    assert repeated.error is None
    assert repeated.payload["status"] == "interrupted"
    assert store.count_messages("role:mira") == 1
    assert not service.chat_service.is_busy("role:mira")


class StreamClient:
    def __init__(self, server, *, write_payload=None):
        self.incoming = asyncio.Queue()
        self.outgoing = asyncio.Queue()
        self.task = asyncio.create_task(
            server.serve_streams(
                read_line=self.incoming.get,
                write_payload=write_payload or self.outgoing.put,
            )
        )

    async def send(self, method, payload=None, *, request_id="request"):
        await self.incoming.put(
            json.dumps({"id": request_id, "method": method, "payload": payload or {}})
        )

    async def receive(self, *, method=None, frame_type="response"):
        async with asyncio.timeout(3):
            while True:
                frame = await self.outgoing.get()
                if frame["type"] == frame_type and (
                    method is None or frame["method"] == method
                ):
                    return frame

    async def close(self):
        await self.incoming.put(None)
        await asyncio.wait_for(self.task, 3)


@asynccontextmanager
async def clients(server, **second_options):
    first = StreamClient(server)
    second = StreamClient(server, **second_options)
    await asyncio.sleep(0)
    try:
        yield first, second
    finally:
        await first.close()
        await second.close()


async def test_connections_share_roles_and_history_but_not_responses(local_bridge):
    async with clients(local_bridge) as (first, second):
        await first.send(
            "roles.create", {"role_id": "mira", "name": "Mira", "system_prompt": "test"}
        )
        created = await first.receive(method="roles.create")
        assert created["error"] is None
        session = local_bridge.runtime.session_manager.get_or_create("role:mira")
        session.add_message("user", "already saved")
        local_bridge.runtime.session_manager.save(session)

        await second.send("roles.list")
        roles = await second.receive(method="roles.list")
        assert [role["id"] for role in roles["payload"]["roles"]] == ["mira"]
        await second.send("session.messagesPage", {"role_id": "mira"})
        history = await second.receive(method="session.messagesPage")
        assert history["error"] is None
        assert history["payload"]["page"]["messages"][-1]["content"] == "already saved"
        assert not any(
            frame["type"] == "response" for frame in list(first.outgoing._queue)
        )


async def test_disconnected_mutation_keeps_ownership_of_shared_write_lane(
    local_bridge, monkeypatch
):
    entered = asyncio.Event()
    release = asyncio.Event()
    second_entered = asyncio.Event()
    original = local_bridge.service.handle

    async def handle(request, **kwargs):
        if request["method"] == "roles.create":
            if request["payload"]["role_id"] == "first":
                entered.set()
                await release.wait()
            else:
                second_entered.set()
        return await original(request, **kwargs)

    monkeypatch.setattr(local_bridge.service, "handle", handle)
    async with clients(local_bridge) as (first, second):
        await first.send(
            "roles.create",
            {"role_id": "first", "name": "First", "system_prompt": "test"},
        )
        await asyncio.wait_for(entered.wait(), 3)
        await first.close()
        await second.send(
            "roles.create",
            {"role_id": "second", "name": "Second", "system_prompt": "test"},
        )
        await second.send("health", request_id="health")
        assert (await second.receive(method="health"))["error"] is None
        assert not second_entered.is_set()
        release.set()
        assert (await second.receive(method="roles.create"))["error"] is None
        assert {role.id for role in local_bridge.role_store.list_roles()} == {
            "first",
            "second",
        }


async def test_accepted_chat_finishes_and_publishes_to_remaining_client(
    local_bridge, monkeypatch
):
    started, finish = asyncio.Event(), asyncio.Event()
    service = local_bridge.service._current.service
    # Control the model boundary, keeping real admission, persistence, turn
    # ownership and deferred terminal delivery in the production chat service.
    monkeypatch.setattr(service, "model_resolver", None)

    async def run_chat_turn(*, emit_event, session_key, request_id, **_kwargs):
        started.set()
        await finish.wait()
        session = service.session_manager.get_or_create(session_key)
        session.add_message("assistant", "finished after disconnect")
        service.session_manager.save(session)
        await emit_event(
            completed_event(
                request_id, session_key, _kwargs["turn_id"], "finished after disconnect"
            )
        )
        await service._emit_session_updated(
            request_id=request_id,
            session=session,
            emit_event=emit_event,
            messages=[session.messages[-1]],
        )

    monkeypatch.setattr(service.chat_service, "run_chat_turn", run_chat_turn)
    async with clients(local_bridge) as (first, second):
        await first.send(
            "roles.create", {"role_id": "mira", "name": "Mira", "system_prompt": "test"}
        )
        assert (await first.receive())["error"] is None
        await first.send(
            "chat.send", {"role_id": "mira", "content": "hello", "turn_id": "turn-1"}
        )
        assert (await first.receive(method="chat.send"))["error"] is None
        await asyncio.wait_for(started.wait(), 3)
        await first.close()
        assert service.chat_service.is_busy("role:mira")
        finish.set()
        await second.receive(method="chat.done", frame_type="event")
        update = await second.receive(method="session.updated", frame_type="event")
        assert (
            update["payload"]["messages"][-1]["content"] == "finished after disconnect"
        )
        assert not service.chat_service.is_busy("role:mira")
        await second.send("health")
        assert (await second.receive(method="health"))["error"] is None


@pytest.mark.parametrize("broken", [False, True])
async def test_slow_or_broken_writer_does_not_block_other_clients(local_bridge, broken):
    writing = asyncio.Event()

    async def blocked_writer(_payload):
        writing.set()
        if broken:
            raise ConnectionError("reader disappeared")
        await asyncio.Event().wait()

    async with clients(local_bridge, write_payload=blocked_writer) as (
        healthy,
        stalled,
    ):
        for index in range(140):
            await local_bridge.service.publish_event(
                {"id": str(index), "type": "event", "method": "sample", "payload": {}}
            )
            await asyncio.sleep(0)
        await asyncio.wait_for(stalled.task, 3)
        await healthy.send("health")
        assert (await healthy.receive(method="health"))["error"] is None
        assert writing.is_set()


async def test_process_close_cancels_work_and_releases_all_connections(
    local_bridge, monkeypatch
):
    started, cancelled = asyncio.Event(), asyncio.Event()

    async def handle(_request, **_kwargs):
        started.set()
        try:
            await asyncio.Event().wait()
        finally:
            cancelled.set()

    monkeypatch.setattr(local_bridge.service, "handle", handle)
    async with clients(local_bridge) as (first, second):
        await first.send(
            "roles.create", {"role_id": "mira", "name": "Mira", "system_prompt": "test"}
        )
        await asyncio.wait_for(started.wait(), 3)
        await asyncio.wait_for(local_bridge.aclose(), 3)
        assert cancelled.is_set()
        assert first.task.done() and second.task.done()
        assert not local_bridge.service.has_event_listeners


def enable_probe_communication(bridge):
    """Control only the kernel declaration lookup; use real communication state."""
    communication = bridge.service._current.service.plugin_rpc_registry.communication
    communication.bind_resolver(lambda plugin: () if plugin == "probe" else None)


async def open_context(client, owner):
    await client.send(
        "plugins.communication.open",
        {"plugin_id": "probe", "owner": owner, "renderer": "same-document"},
    )
    opened = await client.receive(method="plugins.communication.open")
    assert opened["error"] is None
    return {"plugin_id": "probe", "owner": owner, **opened["payload"]}


async def test_disconnect_releases_only_its_plugin_contexts_and_allows_reconnect(
    local_bridge,
):
    enable_probe_communication(local_bridge)
    async with clients(local_bridge) as (provider, consumer):
        old_context = await open_context(provider, "old-provider")
        live_context = await open_context(consumer, "still-connected")
        await provider.send(
            "plugins.communication.register", {**old_context, "name": "sample"}
        )
        assert (await provider.receive())["error"] is None
        await consumer.send(
            "plugins.communication.call", {**live_context, "name": "sample"}
        )
        request = await provider.receive(method="probe.__request", frame_type="event")
        assert request["payload"]["owner"] == "old-provider"
        await provider.close()
        failed_call = await consumer.receive(method="plugins.communication.call")
        assert failed_call["error"]["code"] == "plugin_unavailable"
        # A shared renderer id does not make the other connection's owner ours.
        await consumer.send("plugins.communication.resolve", live_context)
        assert (await consumer.receive())["payload"]["available"] is True
        new_context = await open_context(consumer, "new-provider")
        await consumer.send(
            "plugins.communication.register", {**new_context, "name": "sample"}
        )
        assert (await consumer.receive())["error"] is None


@pytest.mark.parametrize("delay_after_open", [False, True])
async def test_open_finishing_after_disconnect_does_not_leave_an_owner(
    local_bridge, monkeypatch, delay_after_open
):
    enable_probe_communication(local_bridge)
    waiting, release, finished = asyncio.Event(), asyncio.Event(), asyncio.Event()
    original = local_bridge.service.handle
    generation = (
        local_bridge.service._current.service.plugin_rpc_registry.communication.generation
    )

    async def handle(request, **kwargs):
        if request["method"] != "plugins.communication.open":
            return await original(request, **kwargs)
        response = None
        if delay_after_open:
            response = await original(request, **kwargs)
        waiting.set()
        await release.wait()
        if not delay_after_open:
            response = await original(request, **kwargs)
        finished.set()
        return response

    monkeypatch.setattr(local_bridge.service, "handle", handle)
    async with clients(local_bridge) as (first, second):
        await first.send(
            "plugins.communication.open",
            {
                "plugin_id": "probe",
                "owner": "late-owner",
                "renderer": "old-document",
            },
        )
        await asyncio.wait_for(waiting.wait(), 3)
        await first.close()
        release.set()
        await asyncio.wait_for(finished.wait(), 3)
        await second.send(
            "plugins.communication.resolve",
            {
                "plugin_id": "probe",
                "owner": "late-owner",
                "generation": generation,
            },
        )
        rejected = await second.receive()
        assert rejected["error"]["code"] == "plugin_invalid_owner"


async def test_authenticated_access_control_bypasses_busy_mutation_for_both_clients(
    local_bridge, monkeypatch
):
    entered, release = asyncio.Event(), asyncio.Event()
    original = local_bridge.service.handle
    revoked = False

    async def control(method, _payload, caller):
        nonlocal revoked
        if method == "remote.devices.revoke":
            revoked = True
            return {"revoked": True, "authority": caller.authority}
        return None

    async def handle(request, **kwargs):
        if request["method"] == "roles.create":
            entered.set()
            await release.wait()
        return await original(request, **kwargs)

    local_bridge.set_remote_access(
        SimpleNamespace(
            management=SimpleNamespace(
                handle=control,
                bind_events=lambda _: None,
            ),
            bind_scope_cleanup=lambda _: None,
        )
    )
    monkeypatch.setattr(local_bridge.service, "handle", handle)
    async with clients(local_bridge) as (first, second):
        await first.send(
            "roles.create", {"role_id": "mira", "name": "Mira", "system_prompt": "test"}
        )
        await entered.wait()
        from client_api.caller import ClientCaller
        from desktop_bridge.operation_context import PROCESS_EPOCH

        payload = {
            "operation_id": "revoke",
            "expected_epoch": PROCESS_EPOCH,
            "device_id": "device",
        }
        shared = await local_bridge.invoke(
            {"id": "public", "method": "remote.devices.revoke", "payload": payload},
            caller=ClientCaller.paired_owner("device", lambda: None),
        )
        assert shared.error is None and shared.payload["authority"] == "paired_owner"
        await second.send("remote.devices.revoke", payload)
        assert (await second.receive())["payload"]["revoked"] is True
        release.set()
        assert (await first.receive())["error"] is None


async def test_cancelling_internal_caller_does_not_cancel_accepted_mutation(
    local_bridge, monkeypatch
):
    entered, release, finished = asyncio.Event(), asyncio.Event(), asyncio.Event()
    original = local_bridge.service.handle

    async def handle(request, **kwargs):
        entered.set()
        await release.wait()
        result = await original(request, **kwargs)
        finished.set()
        return result

    monkeypatch.setattr(local_bridge.service, "handle", handle)
    caller = asyncio.create_task(
        local_bridge.invoke(
            {
                "id": "public",
                "method": "roles.create",
                "payload": {"role_id": "mira", "name": "Mira", "system_prompt": "test"},
            }
        )
    )
    await entered.wait()
    caller.cancel()
    with pytest.raises(asyncio.CancelledError):
        await caller
    release.set()
    await asyncio.wait_for(finished.wait(), 3)
    assert local_bridge.role_store.get_role("mira") is not None


async def test_disconnected_callers_keep_pending_admission_until_work_completes(
    local_bridge, monkeypatch
):
    """Reconnecting cannot turn a bounded public queue into unlimited work."""
    monkeypatch.setattr("desktop_bridge.server._MAX_PENDING_INVOCATIONS", 3)
    entered, release = asyncio.Event(), asyncio.Event()
    original = local_bridge.service.handle

    async def handle(request, **kwargs):
        if request["method"] == "roles.create":
            entered.set()
            await release.wait()
        return await original(request, **kwargs)

    monkeypatch.setattr(local_bridge.service, "handle", handle)
    revoked = False

    async def control(method, _payload, _caller):
        nonlocal revoked
        if method == "remote.devices.revoke":
            revoked = True
            return {"revoked": True}
        return None

    local_bridge.set_remote_access(
        SimpleNamespace(
            management=SimpleNamespace(
                handle=control,
                bind_events=lambda _: None,
            ),
            bind_scope_cleanup=lambda _: None,
        )
    )
    async with clients(local_bridge) as (owner, local):
        await owner.send(
            "roles.create", {"role_id": "mira", "name": "Mira", "system_prompt": "test"}
        )
        await asyncio.wait_for(entered.wait(), 3)
        try:
            for cycle in range(3):
                caller = asyncio.create_task(
                    local_bridge.invoke(
                        {
                            "id": f"connection-{cycle}",
                            "method": "session.openByRole",
                            "payload": {"role_id": "mira"},
                        }
                    )
                )
                await asyncio.sleep(0)
                caller.cancel()
                with pytest.raises(asyncio.CancelledError):
                    await caller
            rejected = await asyncio.wait_for(
                local_bridge.invoke(
                    {
                        "id": "over-capacity",
                        "method": "session.openByRole",
                        "payload": {"role_id": "mira"},
                    }
                ),
                0.5,
            )
            assert rejected.id == "over-capacity"
            assert rejected.method == "session.openByRole"
            assert rejected.error is not None and rejected.error.code == "busy"
            # Only accepted work remains; the rejected request added no waiter.
            assert len(local_bridge._dispatcher._tasks) == 4
            await local.send("health")
            assert (await local.receive(method="health"))["payload"]["ok"]
            from desktop_bridge.operation_context import PROCESS_EPOCH

            await local.send(
                "remote.devices.revoke",
                {
                    "operation_id": "revoke",
                    "expected_epoch": PROCESS_EPOCH,
                    "device_id": "device",
                },
            )
            assert (await local.receive(method="remote.devices.revoke"))[
                "error"
            ] is None
            assert revoked
        finally:
            release.set()
        assert (await owner.receive(method="roles.create"))["error"] is None
        async with asyncio.timeout(3):
            while local_bridge._dispatcher._tasks:
                await asyncio.sleep(0)
        recovered = await local_bridge.invoke(
            {
                "id": "new-capacity",
                "method": "session.openByRole",
                "payload": {"role_id": "mira"},
            }
        )
        assert recovered.error is None
        assert recovered.payload["session"]["key"] == "role:mira"


async def test_shutdown_settles_invocations_that_never_entered_execution(
    local_bridge, monkeypatch
):
    """Dispatcher cancellation before execute must still wake invoke callers."""
    entered = asyncio.Event()

    async def blocked_handle(_request, **_kwargs):
        entered.set()
        await asyncio.Event().wait()

    monkeypatch.setattr(local_bridge.service, "handle", blocked_handle)
    first = asyncio.create_task(
        local_bridge.invoke({"id": "running", "method": "roles.create"})
    )
    await asyncio.wait_for(entered.wait(), 3)
    queued = asyncio.create_task(
        local_bridge.invoke({"id": "queued", "method": "roles.create"})
    )
    await asyncio.sleep(0)
    assert not queued.done()
    await asyncio.wait_for(local_bridge.aclose(), 3)
    outcomes = await asyncio.wait_for(
        asyncio.gather(first, queued, return_exceptions=True), 0.5
    )
    assert all(isinstance(outcome, asyncio.CancelledError) for outcome in outcomes)
    assert not local_bridge._invocations
