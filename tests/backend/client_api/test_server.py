"""Exercise the actual local WebSocket boundary and shared settings transaction."""

import asyncio
import json
from contextlib import asynccontextmanager

import pytest
from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed, InvalidStatus

from client_api.contracts.requests import CLIENT_API_VERSION
from client_api.server import LocalClientServer


@asynccontextmanager
async def connection(endpoint, **kwargs):
    async with connect(endpoint["url"], proxy=None, **kwargs) as socket:
        await socket.send(json.dumps({"type": "auth", "token": endpoint["token"]}))
        ready = json.loads(await socket.recv())
        assert ready["type"] == "ready" and ready["protocol"] == 1
        assert (
            ready["client_api_version"] == CLIENT_API_VERSION
            and ready["watermark"] == 0
        )
        assert ready["connection_id"] and ready["epoch"]
        yield socket


async def response(socket):
    async with asyncio.timeout(5):
        while True:
            frame = json.loads(await socket.recv())
            if frame.get("type") == "response":
                return frame


async def test_local_and_paired_accounts_share_incarnation_and_merge_only_changed_fields(
    local_endpoint, local_bridge
):
    from client_api.gateway import RemoteGateway
    from tests.backend.client_api.test_gateway import call, create_role

    await create_role(local_bridge)
    accounts = local_bridge.role_store.accounts
    generation = accounts._runtime.published_generation
    record = accounts.register(
        plugin_id="qq-test",
        platform="qq",
        platform_account_id="owner",
        config_ref="saved-account-reference",
        token="private-token",
        role_id="mira",
        generation=generation,
    ).record
    saved = []
    accounts.set_rules_handler(
        record.plugin_id,
        lambda _ref, rules: saved.append(rules),
        generation=generation,
    )
    accounts.report(
        record.id,
        "private-token",
        generation=generation,
        connection="error",
        error="token=private-token at private/path",
    )
    gateway = RemoteGateway(local_bridge, local_bridge.role_store.workspace)
    remote = await call(
        gateway, "accounts.get", {"role_id": "mira", "account_id": record.id}
    )
    assert remote["error"] is None
    account = remote["payload"]["account"]
    assert account["config_ref"] == "saved-account-reference"
    assert "private-token" not in json.dumps(remote)
    identity = {
        "role_id": "mira",
        "account_id": record.id,
        "account_version": account["account_version"],
    }
    async with connection(local_endpoint) as socket:
        await socket.send(
            json.dumps(
                {
                    "id": "local-get",
                    "method": "accounts.get",
                    "payload": {"role_id": "mira", "account_id": record.id},
                }
            )
        )
        local = await response(socket)
        assert local["payload"] == remote["payload"]
        await socket.send(
            json.dumps(
                {
                    "id": "local-patch",
                    "method": "accounts.rules.set",
                    "payload": {**identity, "patch": {"private_enabled": False}},
                }
            )
        )
        assert (await response(socket))["error"] is None
    patched = await call(
        gateway,
        "accounts.rules.set",
        {**identity, "patch": {"blocked_sender_ids": ["blocked"]}},
    )
    assert patched["error"] is None
    assert not saved[-1].private_enabled and saved[-1].blocked_sender_ids == (
        "blocked",
    )
    assert (
        patched["payload"]["account"]["account_version"] == identity["account_version"]
    )


async def test_identity_account_label_comes_from_the_shared_published_account(
    local_bridge,
):
    from client_api.gateway import RemoteGateway
    from core.identity import IdentityChat
    from tests.backend.client_api.test_gateway import call, create_role

    await create_role(local_bridge)
    roles = local_bridge.role_store
    record = roles.accounts.register(
        plugin_id="qq-test",
        platform="qq",
        platform_account_id="owner",
        config_ref="account-private-reference",
        token="private-token",
        role_id="mira",
        display_name="小栞",
        generation=roles.accounts._runtime.published_generation,
    ).record
    code = roles.identities.create_pairing_code()
    bound = roles.identities.pair(
        code.code,
        record=record,
        user_id="peer",
        scope="account",
        chat=IdentityChat(record.id, "qq", "peer"),
    )
    assert bound is not None
    local = await local_bridge.invoke(
        {"id": "identities", "method": "identities.list", "payload": {}}
    )
    gateway = RemoteGateway(local_bridge, roles.workspace)
    remote = await call(gateway, "identities.list")
    assert local.error is remote["error"] is None
    assert local.payload == remote["payload"]
    identity = remote["payload"]["identities"][0]
    assert identity["account_label"] == "小栞"
    assert identity["account_id"] == record.id and identity["scope"] == "account"
    assert "account-private-reference" not in json.dumps(remote)


@pytest.fixture
async def local_endpoint(local_bridge):
    server = LocalClientServer(local_bridge)
    try:
        yield await server.start()
    finally:
        await server.aclose()


async def test_authentication_and_browser_origin_are_checked_before_dispatch(
    local_endpoint,
):
    async with connect(local_endpoint["url"], proxy=None) as socket:
        await socket.send(json.dumps({"id": "bypass", "method": "roles.list"}))
        with pytest.raises(ConnectionClosed) as failure:
            await socket.recv()
        assert failure.value.rcvd.code == 1008
    async with connect(local_endpoint["url"], proxy=None) as socket:
        await socket.send(json.dumps({"type": "auth", "token": "wrong-token"}))
        with pytest.raises(ConnectionClosed):
            await socket.recv()
    with pytest.raises(InvalidStatus) as rejected:
        async with connection(local_endpoint, origin="https://untrusted.example"):
            pytest.fail("a web page must not reach the trusted local transport")
    assert rejected.value.response.status_code == 403
    async with connection(local_endpoint) as socket:
        await socket.send(json.dumps({"id": "healthy", "method": "health"}))
        assert (await response(socket))["payload"]["ok"] is True


async def test_connections_share_settings_transaction_and_survive_peer_disconnect(
    local_bridge, local_endpoint
):
    async with (
        connection(local_endpoint) as first,
        connection(local_endpoint) as second,
    ):
        status = local_bridge.service.status()
        for socket, operation in ((first, "first"), (second, "second")):
            await socket.send(
                json.dumps(
                    {
                        "id": operation,
                        "method": "runtime.apply",
                        "payload": {
                            "operation_id": operation,
                            "expected_generation": status["generation"],
                            "config_toml": status["config_toml"]
                            + "\n[desktop.chat]\nstreaming_enabled = true\n"
                            + f"# {operation}\n",
                        },
                    }
                )
            )
        responses = await asyncio.gather(response(first), response(second))
        successes = [result for result in responses if not result["error"]]
        errors = [result["error"] for result in responses if result["error"]]
        assert len(successes) == len(errors) == 1
        assert errors[0]["code"] == "runtime_generation_conflict"
        await first.close()
        await second.send(json.dumps({"id": "still-alive", "method": "runtime.status"}))
        assert (await response(second))["payload"]["generation"] == status[
            "generation"
        ] + 1
    async with connection(local_endpoint) as third:
        await third.send(json.dumps({"id": "reconnected", "method": "health"}))
        assert (await response(third))["payload"]["ok"] is True


async def test_local_and_paired_owners_share_business_admission_without_private_authority(
    local_bridge, local_endpoint, monkeypatch
):
    """Actual sockets agree on input/errors, while a device cannot become owner IPC."""
    import httpx

    from client_api.access import RemoteAccessController
    from tests.backend.client_api.test_access import (
        HEADERS,
        ORIGIN,
        pair,
        remote_socket,
        unused_port,
    )
    from tests.backend.client_api.test_gateway import create_role

    await create_role(local_bridge, description="x" * (2 * 1024 * 1024 + 1))
    controller = RemoteAccessController(
        local_bridge, local_bridge.runtime.session_manager.workspace
    )
    await controller.handle(
        "remote.configure",
        {"enabled": True, "public_origin": ORIGIN, "port": unused_port()},
    )
    try:
        async with httpx.AsyncClient(
            base_url=controller.status()["local_url"], headers=HEADERS, trust_env=False
        ) as http:
            token, _, _ = await pair(controller, http)
            async with (
                connection(local_endpoint, max_size=None) as local,
                remote_socket(controller, token, max_size=None) as remote,
            ):
                catalog = {"id": "catalog", "method": "roles.list", "payload": {}}
                await local.send(json.dumps(catalog))
                await remote.send(json.dumps(catalog))
                local_roles, remote_roles = await asyncio.gather(
                    response(local), response(remote)
                )
                assert local_roles["error"] is None and remote_roles["error"] is None
                assert local_roles["payload"] == remote_roles["payload"]
                assert (
                    len(remote_roles["payload"]["roles"][0]["description"])
                    > 2 * 1024 * 1024
                )
                from client_api import frames

                with monkeypatch.context() as budget:
                    budget.setattr(frames, "MAX_OUTBOUND_BYTES", 1024)
                    await local.send(json.dumps(catalog))
                    await remote.send(json.dumps(catalog))
                    for oversized in await asyncio.gather(
                        response(local), response(remote)
                    ):
                        assert (
                            oversized["id"] == "catalog"
                            and oversized["method"] == "roles.list"
                        )
                        assert oversized["error"]["code"] == "response_too_large"
                        assert "request_outcome" not in oversized["error"]["details"]

                # A strict cursor contract rejects the same coercion on both paths.
                invalid = {
                    "id": "invalid",
                    "method": "session.messagesPage",
                    "payload": {"role_id": "mira", "limit": "50"},
                }
                await local.send(json.dumps(invalid))
                await remote.send(json.dumps(invalid))
                local_error = (await response(local))["error"]
                remote_error = (await response(remote))["error"]
                assert local_error == remote_error
                assert local_error["code"] == "invalid_request"
                assert local_error["details"] == {"request_outcome": "rejected"}

                missing = {
                    "id": "missing",
                    "method": "session.sync",
                    "payload": {"role_id": "absent"},
                }
                await local.send(json.dumps(missing))
                await remote.send(json.dumps(missing))
                assert (await response(local))["error"]["code"] == "role_not_found"
                assert (await response(remote))["error"]["code"] == "role_not_found"

                cancel = {
                    "id": "cancel",
                    "method": "chat.cancel",
                    "payload": {"role_id": "mira", "turn_id": "finished"},
                }
                await local.send(json.dumps(cancel))
                await remote.send(json.dumps(cancel))
                assert (await response(local))["payload"]["session_key"] == "role:mira"
                assert (await response(remote))["payload"]["session_key"] == "role:mira"

                await remote.send(
                    json.dumps(
                        {
                            "id": "spoof",
                            "method": "runtime.status",
                            "payload": {},
                            "authority": "local_owner",
                        }
                    )
                )
                forbidden = await response(remote)
                assert forbidden["error"]["code"] == "forbidden"
                assert not forbidden["payload"]

                await local_bridge.service.publish_event(
                    {
                        "id": "private",
                        "type": "event",
                        "method": "private.test",
                        "payload": {},
                    }
                )
                private = json.loads(await local.recv())
                assert (
                    private["method"] == "private.test" and "watermark" not in private
                )
                await local_bridge.service.publish_event(
                    {
                        "id": "uncached",
                        "type": "event",
                        "method": "roles.updated",
                        "payload": {"role_id": "uncached"},
                    }
                )
                local_event, remote_event = await asyncio.gather(
                    local.recv(), remote.recv()
                )
                local_event, remote_event = json.loads(local_event), json.loads(
                    remote_event
                )
                assert local_event["watermark"] == remote_event["watermark"] == 1
                assert local_event["epoch"] == remote_event["epoch"]
                assert local_event["connection_id"] != remote_event["connection_id"]

                original = local_bridge.service.handle
                entered, release = asyncio.Event(), asyncio.Event()
                waiting = 0

                async def hold_sync(request, **kwargs):
                    nonlocal waiting
                    if request["method"] == "session.sync":
                        waiting += 1
                        if waiting == 2:
                            entered.set()
                        await release.wait()
                    return await original(request, **kwargs)

                with monkeypatch.context() as holding:
                    holding.setattr(local_bridge.service, "handle", hold_sync)
                    sync = {
                        "id": "observed",
                        "method": "session.sync",
                        "payload": {"role_id": "mira"},
                    }
                    await local.send(json.dumps(sync))
                    await remote.send(json.dumps(sync))
                    await asyncio.wait_for(entered.wait(), 3)
                    await local_bridge.service.publish_event(
                        {
                            "id": "during-sync",
                            "type": "event",
                            "method": "roles.updated",
                            "payload": {},
                        }
                    )
                    release.set()
                    snapshots = await asyncio.gather(response(local), response(remote))
                for snapshot, event in zip(snapshots, (local_event, remote_event)):
                    assert snapshot["error"] is None
                    assert snapshot["payload"]["watermark"] == 1
                    assert snapshot["payload"]["observed_watermark"] == 2
                    assert (
                        snapshot["payload"]["connection_id"] == event["connection_id"]
                    )
                    assert snapshot["payload"]["epoch"] == event["epoch"]

                # Business text no longer has a new character cap; the paired
                # transport still rejects oversized frames before any write.
                from client_api.remote_server import MAX_MESSAGE_BYTES

                await remote.send(
                    json.dumps(
                        {
                            "id": "oversized",
                            "method": "chat.send",
                            "payload": {
                                "role_id": "mira",
                                "content": "x" * (MAX_MESSAGE_BYTES + 1),
                                "operation_id": "oversized",
                            },
                        }
                    )
                )
                with pytest.raises(ConnectionClosed):
                    await remote.recv()
                store = local_bridge.runtime.session_manager._store
                assert store.count_messages("role:mira") == 0
    finally:
        await controller.aclose()


async def test_local_owner_preserves_long_text_and_full_quote(
    local_bridge, local_endpoint, monkeypatch
):
    """Unifying requests must not discard formerly supported Windows content."""
    from tests.backend.client_api.test_gateway import create_role

    await create_role(local_bridge)
    service = local_bridge.service._current.service
    monkeypatch.setattr(service, "model_resolver", None)

    async def finished_turn(**_kwargs):
        return None

    monkeypatch.setattr(service.chat_service, "run_chat_turn", finished_turn)
    content, quote = "long text " * 4000, "quoted text " * 1000
    async with connection(local_endpoint) as local:
        await local.send(
            json.dumps(
                {
                    "id": "long-message",
                    "method": "chat.send",
                    "payload": {
                        "role_id": "mira",
                        "content": content.strip(),
                        "reply_to_content": quote.strip(),
                        "operation_id": "long-message",
                    },
                }
            )
        )
        result = await response(local)
    assert result["error"] is None
    store = service.session_manager._store
    receipt = store.chat_operation("local", "long-message")
    assert receipt is not None
    message = store.get_message(receipt["message_id"])
    assert message["content"] == content.strip()
    assert message["metadata"]["reply_to_content"] == quote.strip()
    await asyncio.gather(*(turn.task for turn in service.chat_service._turns))


async def test_oversized_business_events_close_both_connections_explicitly(
    local_bridge, local_endpoint, monkeypatch
):
    """A missing event ends the connection so recovery cannot accept a hidden gap."""
    import httpx
    from client_api import frames
    from client_api.access import RemoteAccessController
    from tests.backend.client_api.test_access import (
        HEADERS,
        ORIGIN,
        pair,
        remote_socket,
        unused_port,
    )
    from tests.backend.client_api.test_gateway import create_role

    await create_role(local_bridge)
    controller = RemoteAccessController(
        local_bridge, local_bridge.runtime.session_manager.workspace
    )
    await controller.handle(
        "remote.configure",
        {"enabled": True, "public_origin": ORIGIN, "port": unused_port()},
    )
    try:
        async with httpx.AsyncClient(
            base_url=controller.status()["local_url"], headers=HEADERS, trust_env=False
        ) as http:
            token, _, _ = await pair(controller, http)
            async with (
                connection(local_endpoint) as local,
                remote_socket(controller, token) as remote,
            ):
                with monkeypatch.context() as budget:
                    budget.setattr(frames, "MAX_OUTBOUND_BYTES", 256)
                    await local_bridge.service.publish_event(
                        {
                            "id": "oversized-event",
                            "type": "event",
                            "method": "chat.delta",
                            "payload": {
                                "session_key": "role:mira",
                                "turn_id": "t",
                                "content_delta": "x" * 300,
                                "thinking_delta": "",
                            },
                        }
                    )
                    for socket in (local, remote):
                        with pytest.raises(ConnectionClosed) as closed:
                            await socket.recv()
                        assert closed.value.rcvd.code == 1009
            async with (
                connection(local_endpoint) as local,
                remote_socket(controller, token) as remote,
            ):
                for socket in (local, remote):
                    await socket.send(
                        json.dumps(
                            {
                                "id": "recover",
                                "method": "session.sync",
                                "payload": {"role_id": "mira"},
                            }
                        )
                    )
                    snapshot = await response(socket)
                    assert snapshot["error"] is None
                    assert snapshot["payload"]["watermark"] == 0
                    assert snapshot["payload"]["observed_watermark"] == 0
    finally:
        await controller.aclose()


@pytest.fixture
async def memory_boundary(local_bridge):
    from types import SimpleNamespace
    from agent.plugin_host.call_gate import PluginCallGate
    from desktop_bridge.memory_reads import MemoryReadAdapter, MEMORY_READ_METHODS
    from desktop_bridge.method_policy import MethodPolicy
    from shiori_sdk.rpc import Concurrency
    from core.common.runtime_scope import current_runtime_lease
    from tests.backend.client_api.test_gateway import create_role

    await create_role(local_bridge)
    app = local_bridge.service.app
    registry = app.core.plugin_rpc
    view = SimpleNamespace(
        state="ACTIVE",
        plugin_id="memoryprobe",
        activation_token="first",
        record=SimpleNamespace(manifest=SimpleNamespace(provides=["memory_engine"])),
    )
    kernel = SimpleNamespace(
        views=lambda: [view], kernel=SimpleNamespace(get=lambda _: object())
    )
    gate = PluginCallGate("memoryprobe")
    states = []

    async def read(payload):
        lease = current_runtime_lease()
        assert lease is not None and lease.core is app.core
        states.append(payload)
        if payload.get("q") == "fail":
            raise RuntimeError("credential=DO_NOT_EXPOSE path=C:/private")
        return {
            "role_id": payload["role_id"],
            "status": "ready",
            "items": [],
            "total": 0,
        }

    for method in MEMORY_READ_METHODS:
        registry.register(
            "memoryprobe." + method,
            "memoryprobe",
            gate.guard(read),
            MethodPolicy(concurrency=Concurrency.MUTATION),
        )
    local_bridge._memory = MemoryReadAdapter(
        lambda: kernel,
        lambda: registry,
        lambda: app.generation,
        local_bridge.role_store,
    )
    yield SimpleNamespace(
        view=view,
        states=states,
        revision=local_bridge._memory.provider()["provider_revision"],
    )
    for method in MEMORY_READ_METHODS:
        registry.unregister("memoryprobe." + method)


async def test_local_stream_memory_uses_captured_guard_policy_and_runtime_context(
    local_bridge, local_endpoint, memory_boundary
):
    async with connection(local_endpoint) as socket:
        await socket.send(
            json.dumps(
                {
                    "id": "memory",
                    "method": "roles.memory.semantic.list",
                    "payload": {
                        "role_id": "mira",
                        "provider_revision": memory_boundary.revision,
                    },
                }
            )
        )
        answer = await response(socket)
        assert answer["error"] is None and answer["payload"]["items"] == []
        assert memory_boundary.states == [{"role_id": "mira"}]


async def test_paired_memory_queued_old_provider_never_reads_successor_and_errors_are_safe(
    local_bridge, memory_boundary
):
    from client_api.gateway import RemoteGateway
    from tests.backend.client_api.test_gateway import call

    gateway = RemoteGateway(local_bridge, local_bridge.role_store.workspace)
    lock = local_bridge._dispatcher._mutation_lock
    await lock.acquire()
    pending = asyncio.create_task(
        call(
            gateway,
            "roles.memory.semantic.list",
            {"role_id": "mira", "provider_revision": memory_boundary.revision},
        )
    )
    await asyncio.sleep(0)
    # If the public alias incorrectly took a read lane it would execute here.
    await asyncio.sleep(0)
    assert not pending.done() and memory_boundary.states == []
    memory_boundary.view.activation_token = "replacement"
    lock.release()
    answer = await pending
    assert (
        answer["error"]["code"] == "memory_provider_changed"
        and memory_boundary.states == []
    )
    answer = await call(
        gateway,
        "roles.memory.semantic.list",
        {
            "role_id": "mira",
            "provider_revision": local_bridge._memory.provider()["provider_revision"],
            "q": "fail",
        },
    )
    assert answer["error"]["code"] == "memory_read_failed"
    assert "DO_NOT_EXPOSE" not in json.dumps(answer) and "C:/private" not in json.dumps(
        answer
    )
