"""Connections never own shared mutations, accepted turns, or other writers."""

import asyncio
import json
from contextlib import asynccontextmanager

import pytest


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
        await second.send("session.messagesPage", {"session_key": "role:mira"})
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
            {"id": request_id, "type": "event", "method": "chat.done", "payload": {}}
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
        await first.send("roles.create")
        await asyncio.wait_for(started.wait(), 3)
        await asyncio.wait_for(local_bridge.aclose(), 3)
        assert cancelled.is_set()
        assert first.task.done() and second.task.done()
        assert not local_bridge.service.has_event_listeners
