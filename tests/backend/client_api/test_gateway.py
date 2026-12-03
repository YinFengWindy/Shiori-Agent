"""The public gateway admits owner chat without exposing desktop authority."""

import asyncio
import json

import pytest

from client_api.gateway import RemoteGateway
from client_api.caller import ClientCaller


async def create_role(bridge, role_id="mira", **extra):
    runtime_config = extra.pop("runtime_config", None)
    response = await bridge.invoke(
        {
            "id": "create",
            "method": "roles.create",
            "payload": {
                "role_id": role_id,
                "name": "Mira",
                "system_prompt": "private persona",
                **extra,
            },
        }
    )
    assert response.error is None
    if runtime_config is not None:
        bridge.role_store.update_role(role_id, runtime_config=runtime_config)


async def call(gateway, method, payload=None, **kwargs):
    return await gateway.invoke(
        {"id": "phone", "method": method, "payload": payload or {}},
        caller=ClientCaller.paired_owner(
            "test-device", kwargs.get("authorize", lambda: None)
        ),
    )


async def test_owner_role_views_share_configuration_and_hide_private_session_state(
    local_bridge,
):
    managed = local_bridge.runtime.session_manager.workspace / "imports" / "tool.png"
    managed.parent.mkdir(parents=True, exist_ok=True)
    managed.write_bytes(b"image")
    await create_role(
        local_bridge, runtime_config={"secret": "private config", "path": str(managed)}
    )
    gateway = RemoteGateway(
        local_bridge, local_bridge.runtime.session_manager.workspace
    )
    roles = await call(gateway, "roles.list")
    assert roles["error"] is None and roles["payload"]["roles"][0]["id"] == "mira"
    local_roles = await local_bridge.invoke(
        {"id": "local", "method": "roles.list", "payload": {}}
    )
    assert roles["payload"] == local_roles.payload
    assert roles["payload"]["roles"][0]["runtime_config"]["secret"] == "private config"
    session = local_bridge.runtime.session_manager.get_or_create("role:mira")
    session.metadata["token"] = "session-secret"
    session.add_message(
        "user", "desktop hello", metadata={"private_field": "message-secret"}
    )
    session.messages[-1]["unexpected_field"] = "top-level-secret"
    session.add_message(
        "assistant",
        "desktop reply",
        reasoning_content="public thought",
        proactive=True,
        metadata={
            "streamed_reply": True,
            "interrupted_reply": True,
            "private_field": "message-secret",
            "turn_metrics": {
                "total_tokens": 321,
                "thinking_duration_ms": 40,
                "private_field": "metrics-secret",
            },
        },
    )
    session.add_message(
        "user", "external-secret", metadata={"thread_id": "network:mira:qq:group"}
    )
    session.messages[1]["tool_chain"] = [
        {
            "text": "",
            "reasoning_content": "",
            "calls": [
                {
                    "call_id": "reference",
                    "name": "read",
                    "status": "success",
                    "arguments": {"path": str(managed)},
                    "final_arguments": {"path": str(managed)},
                    "result": str(managed),
                }
            ],
        }
    ]
    local_bridge.runtime.session_manager.save(session)
    page = await call(gateway, "session.messagesPage", {"role_id": "mira"})
    assert page["error"] is None
    assert [row["content"] for row in page["payload"]["page"]["messages"]] == [
        "desktop hello",
        "desktop reply",
    ]
    assert "secret" not in json.dumps(page)
    assert page["payload"]["page"]["total_count"] == 2
    snapshot = await call(gateway, "session.sync", {"role_id": "mira"})
    assert snapshot["error"] is None
    assert "secret" not in json.dumps(snapshot)
    # Live updates use the same isolation, including plugin payloads and metadata.
    assert (
        gateway.project_event(
            {
                "type": "event",
                "method": "probe.__request",
                "payload": {"owner": "secret"},
            }
        )
        is None
    )
    projected = gateway.project_event(
        {
            "type": "event",
            "method": "session.updated",
            "payload": local_bridge.service._current.service._build_session_update_payload(
                session, change="message_appended", messages=session.messages
            ),
        }
    )
    assert projected is not None
    assert [row["content"] for row in projected["payload"]["messages"]] == [
        "desktop hello",
        "desktop reply",
    ]
    assert "secret" not in json.dumps(projected)
    # A persisted reply needs its stream marker to retain the thinking section.
    # Only the two display metrics may accompany it across the public boundary.
    for rows in (
        page["payload"]["page"]["messages"],
        snapshot["payload"]["page"]["messages"],
        projected["payload"]["messages"],
    ):
        reply = rows[1]
        assert reply["reasoning_content"] == "public thought"
        assert reply["metadata"]["streamed_reply"] is True
        assert reply["metadata"]["interrupted_reply"] is True
        assert reply["metadata"]["proactive"] is True
        assert reply["metadata"]["turn_metrics"] == {
            "total_tokens": 321,
            "thinking_duration_ms": 40,
        }
    assert not gateway.media._grants
    service = local_bridge.service._current.service
    published = []
    service.add_event_listener(published.append)
    await service._broadcast_session_updated(
        request_id="channel-only", session=session, messages=[session.messages[-1]]
    )
    channel_update = next(event for event in published if event["id"] == "channel-only")
    assert channel_update["payload"]["messages"] == []
    assert "external-secret" not in json.dumps(channel_update)
    assert gateway.project_event(channel_update)["payload"]["messages"] == []
    deleted = await local_bridge.invoke(
        {"id": "delete", "method": "roles.delete", "payload": {"role_id": "mira"}}
    )
    assert deleted.error is None
    await service.publish_event(
        {
            "id": "late",
            "type": "event",
            "method": "chat.delta",
            "payload": {
                "session_key": "role:mira",
                "turn_id": "old",
                "content_delta": "late-secret",
                "thinking_delta": "",
            },
        }
    )
    assert not any(event["id"] == "late" for event in published)
    service.remove_event_listener(published.append)


async def test_public_requests_cannot_spoof_local_controls_or_paths(local_bridge):
    await create_role(local_bridge)
    gateway = RemoteGateway(
        local_bridge, local_bridge.runtime.session_manager.workspace
    )
    for method, payload in (
        ("remote.configure", {"enabled": True}),
        ("plugins.communication.open", {"owner": "fake", "renderer": "desktop"}),
        ("chat.send", {"role_id": "mira", "content": "hello", "platform": "windows"}),
        (
            "chat.send",
            {"role_id": "mira", "content": "hello", "media": ["C:/private/key.png"]},
        ),
        ("session.messagesPage", {"role_id": "mira", "session_key": "qq:group"}),
    ):
        expected = (
            "forbidden"
            if method.startswith(("remote.", "plugins."))
            else "invalid_request"
        )
        error = (await call(gateway, method, payload))["error"]
        assert error["code"] == expected
        assert error["details"] == {"request_outcome": "rejected"}
    assert (
        local_bridge.runtime.session_manager.get_or_create("role:mira").messages == []
    )


async def test_revoked_command_waiting_on_shared_lane_cannot_persist(
    local_bridge, monkeypatch
):
    await create_role(local_bridge)
    gateway = RemoteGateway(
        local_bridge, local_bridge.runtime.session_manager.workspace
    )
    entered, release = asyncio.Event(), asyncio.Event()
    original = local_bridge.service.handle

    async def hold(request, **kwargs):
        if request["method"] == "roles.create":
            entered.set()
            await release.wait()
        return await original(request, **kwargs)

    monkeypatch.setattr(local_bridge.service, "handle", hold)
    first = asyncio.create_task(create_role(local_bridge, "second"))
    await entered.wait()
    permitted = True

    def authorize():
        if not permitted:
            raise PermissionError("revoked")

    pending = asyncio.create_task(
        call(
            gateway,
            "chat.send",
            {"role_id": "mira", "content": "must not persist"},
            authorize=authorize,
        )
    )
    await asyncio.sleep(0)
    assert not pending.done()
    permitted = False
    release.set()
    await first
    with pytest.raises(PermissionError, match="revoked"):
        await pending
    assert (
        local_bridge.runtime.session_manager.get_or_create("role:mira").messages == []
    )


async def test_repeated_public_send_resolves_receipt_before_expired_upload(
    local_bridge, monkeypatch, tmp_path
):
    """One queue admission preserves the original wire fingerprint and side effect."""
    from tests.backend.client_api.test_uploads import chunks, image_bytes

    await create_role(local_bridge)
    service = local_bridge.service._current.service
    monkeypatch.setattr(service, "model_resolver", None)
    started, release = asyncio.Event(), asyncio.Event()
    marker = tmp_path / "one-tool-effect.txt"

    async def turn(*, emit_event, request_id, **_kwargs):
        with marker.open("a", encoding="utf-8") as output:
            output.write("once\n")
        started.set()
        await release.wait()
        await emit_event(
            {
                "id": request_id,
                "type": "event",
                "method": "chat.done",
                "payload": {
                    "session_key": _kwargs["session_key"],
                    "turn_id": _kwargs["turn_id"],
                    "role_id": "mira",
                    "reply": "",
                    "thinking": "",
                    "tools_used": [],
                    "total_tokens": 0,
                    "thinking_duration_ms": 0,
                },
            }
        )

    monkeypatch.setattr(service.chat_service, "run_chat_turn", turn)
    gateway = RemoteGateway(local_bridge, service.session_manager.workspace)
    upload_id, _, _ = await gateway.uploads.receive(
        chunks(image_bytes()),
        device_id="test-device",
        role_id="mira",
        content_type="image/png",
        name="picture.png",
        authorize=lambda: None,
    )
    payload = {
        "role_id": " mira ",
        "content": "image",
        "media": [upload_id],
        "operation_id": "one",
        "turn_id": "turn",
    }
    first = await call(gateway, "chat.send", payload)
    assert first["error"] is None
    await asyncio.wait_for(started.wait(), 2)
    gateway.uploads._record_path(upload_id).unlink()
    try:
        repeated = await call(gateway, "chat.send", {**payload, "turn_id": "retry"})
        assert repeated["error"] is None
        assert repeated["payload"]["message"]["id"] == first["payload"]["message"]["id"]
        assert repeated["payload"]["turn_id"] == "turn"
        assert marker.read_text(encoding="utf-8") == "once\n"
        assert service.session_manager._store.count_messages("role:mira") == 1
    finally:
        release.set()
        await service.chat_service._tasks_by_session["role:mira"].task


async def test_expired_upload_is_rejected_without_a_message_or_receipt(local_bridge):
    """A failed staging reference must let the client correct its draft safely."""
    from tests.backend.client_api.test_uploads import chunks, image_bytes

    await create_role(local_bridge)
    service = local_bridge.service._current.service
    gateway = RemoteGateway(local_bridge, service.session_manager.workspace)
    upload_id, _, _ = await gateway.uploads.receive(
        chunks(image_bytes()),
        device_id="test-device",
        role_id="mira",
        content_type="image/png",
        name="picture.png",
        authorize=lambda: None,
    )
    record_path = gateway.uploads._record_path(upload_id)
    record = json.loads(record_path.read_text(encoding="utf-8"))
    record_path.write_text(json.dumps({**record, "created_at": 0}), encoding="utf-8")
    failed = await call(
        gateway,
        "chat.send",
        {"role_id": "mira", "media": [upload_id], "operation_id": "expired"},
    )
    assert failed["error"]["details"] == {"request_outcome": "rejected"}
    store = service.session_manager._store
    assert store.chat_operation("device:test-device", "expired") is None
    assert store.count_messages("role:mira") == 0


async def test_domain_refusal_leaves_no_receipt_and_allows_corrected_send(
    local_bridge, monkeypatch
):
    """A supported command refusal must not strand the phone's next normal draft."""
    await create_role(local_bridge)
    service = local_bridge.service._current.service
    monkeypatch.setattr(service, "model_resolver", None)

    async def finished_turn(**_kwargs):
        return None

    monkeypatch.setattr(service.chat_service, "run_chat_turn", finished_turn)
    gateway = RemoteGateway(local_bridge, service.session_manager.workspace)
    failed = await call(
        gateway,
        "chat.send",
        {"role_id": "mira", "content": "/compact", "operation_id": "command"},
    )
    assert failed["error"]["code"] == "invalid_request"
    assert failed["error"]["details"] == {"request_outcome": "rejected"}
    receipt = await call(
        gateway, "chat.operation", {"role_id": "mira", "operation_id": "command"}
    )
    assert receipt["payload"]["found"] is False
    store = service.session_manager._store
    assert store.count_messages("role:mira") == 0
    corrected = await call(
        gateway,
        "chat.send",
        {"role_id": "mira", "content": "hello", "operation_id": "corrected"},
    )
    assert corrected["error"] is None
    assert corrected["payload"]["message"]["content"] == "hello"
    assert store.count_messages("role:mira") == 1
    await asyncio.gather(*(turn.task for turn in service.chat_service._turns))


async def test_unconfigured_model_is_rejected_before_acceptance(local_bridge):
    """The real model-selection gate can refuse a send without leaving a receipt."""
    await create_role(local_bridge)
    service = local_bridge.service._current.service
    gateway = RemoteGateway(local_bridge, service.session_manager.workspace)
    failed = await call(
        gateway,
        "chat.send",
        {"role_id": "mira", "content": "hello", "operation_id": "no-model"},
    )
    assert failed["error"]["details"] == {"request_outcome": "rejected"}
    store = service.session_manager._store
    assert store.chat_operation("device:test-device", "no-model") is None
    assert store.count_messages("role:mira") == 0


async def test_paired_retry_reuses_the_original_user_row(local_bridge, monkeypatch):
    """A failed turn retry is a new runner, never a second user submission."""
    role_id = "r" * 128
    await create_role(local_bridge, role_id)
    service = local_bridge.service._current.service
    monkeypatch.setattr(service, "model_resolver", None)
    attempts = []

    async def failed_turn(*, emit_event, request_id, session_key, turn_id, **_kwargs):
        attempts.append(turn_id)
        await emit_event(
            {
                "id": request_id,
                "type": "event",
                "method": "chat.error",
                "payload": {
                    "session_key": session_key,
                    "turn_id": turn_id,
                    "message": "controlled model failure",
                },
            }
        )

    monkeypatch.setattr(service.chat_service, "run_chat_turn", failed_turn)
    gateway = RemoteGateway(local_bridge, service.session_manager.workspace)
    sent = await call(
        gateway,
        "chat.send",
        {
            "role_id": role_id,
            "content": "keep this row",
            "turn_id": "first",
            "operation_id": "original",
        },
    )
    assert sent["error"] is None
    await asyncio.gather(*(turn.task for turn in service.chat_service._turns))
    message_id = sent["payload"]["message"]["id"]
    retried = await call(
        gateway,
        "chat.retry",
        {
            "role_id": role_id,
            "user_message_id": message_id,
            "turn_id": "retry",
        },
    )
    assert retried["error"] is None
    assert retried["payload"]["message"]["id"] == message_id
    assert retried["payload"]["turn_id"] == "retry"
    await asyncio.gather(*(turn.task for turn in service.chat_service._turns))
    assert attempts == ["first", "retry"]
    assert service.session_manager._store.count_messages(f"role:{role_id}") == 1


async def test_failed_upload_retention_does_not_reject_an_accepted_send(
    local_bridge, monkeypatch
):
    """An invalid_request after acceptance must remain recoverable, not resendable."""
    from tests.backend.client_api.test_uploads import chunks, image_bytes

    await create_role(local_bridge)
    service = local_bridge.service._current.service
    monkeypatch.setattr(service, "model_resolver", None)

    async def finished_turn(**_kwargs):
        return None

    monkeypatch.setattr(service.chat_service, "run_chat_turn", finished_turn)
    gateway = RemoteGateway(local_bridge, service.session_manager.workspace)
    upload_id, _, _ = await gateway.uploads.receive(
        chunks(image_bytes()),
        device_id="test-device",
        role_id="mira",
        content_type="image/png",
        name="picture.png",
        authorize=lambda: None,
    )

    def fail_retention(*_args, **_kwargs):
        raise ValueError("controlled failure after message persistence")

    monkeypatch.setattr(gateway.uploads, "retain", fail_retention)
    failed = await call(
        gateway,
        "chat.send",
        {"role_id": "mira", "media": [upload_id], "operation_id": "accepted"},
    )
    assert failed["error"]["code"] == "invalid_request"
    assert failed["error"]["details"] == {}
    receipt = await call(
        gateway, "chat.operation", {"role_id": "mira", "operation_id": "accepted"}
    )
    assert receipt["error"] is None and receipt["payload"]["found"]
    assert service.session_manager._store.count_messages("role:mira") == 1
    await asyncio.gather(*(turn.task for turn in service.chat_service._turns))


async def test_existing_public_receipt_with_omitted_media_survives_shared_admission(
    local_bridge, monkeypatch
):
    """An old accepted public request must not become a conflicting new write."""
    import hashlib

    await create_role(local_bridge)
    service = local_bridge.service._current.service
    monkeypatch.setattr(service, "model_resolver", None)

    async def finished_turn(**_kwargs):
        return None

    monkeypatch.setattr(service.chat_service, "run_chat_turn", finished_turn)
    wire_payload = {
        "role_id": "mira",
        "content": "saved",
        "operation_id": "legacy",
        "turn_id": "original",
    }
    # This is the actual encoding the retired public gateway persisted, including
    # its default [] even when a caller omitted media in the wire request.
    previous_fingerprint = hashlib.sha256(
        json.dumps(
            {
                "role_id": "mira",
                "content": "saved",
                "media": [],
                "reply_to_message_id": None,
                "reply_to_content": None,
                "reply_to_sender": None,
            },
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    existing = await local_bridge.invoke(
        {"id": "old-client", "method": "chat.send", "payload": wire_payload},
        caller_scope="device:test-device",
        operation_fingerprint=previous_fingerprint,
    )
    assert existing.error is None
    await asyncio.gather(*(turn.task for turn in service.chat_service._turns))
    gateway = RemoteGateway(local_bridge, service.session_manager.workspace)
    repeated = await call(
        gateway, "chat.send", {**wire_payload, "turn_id": "new-attempt"}
    )
    assert repeated["error"] is None
    assert repeated["payload"]["message"]["id"] == existing.payload["message"]["id"]
    assert repeated["payload"]["turn_id"] == "original"
    assert service.session_manager._store.count_messages("role:mira") == 1


async def test_paired_chat_runs_existing_agent_and_local_tool(tmp_path, monkeypatch):
    """A controlled model invokes a real host tool; production turn commits run."""
    from dataclasses import replace
    from agent.config import Config
    from agent.provider import LLMProvider, LLMResponse, ToolCall
    from bootstrap.app import RuntimeFeatures, build_app_runtime
    from desktop_bridge.server import DesktopBridgeServer
    from shiori_sdk.tools import Tool

    plugins = tmp_path / "plugins"
    plugins.mkdir()
    monkeypatch.setattr("bootstrap.tools._resolve_plugin_dirs", lambda _: [plugins])
    marker = tmp_path / "local-action.txt"

    class LocalAction(Tool):
        name = "local_action"
        description = "Write a local test marker"
        parameters = {
            "type": "object",
            "properties": {"text": {"type": "string"}},
            "required": ["text"],
        }

        async def execute(self, text, **_kwargs):
            marker.write_text(text, encoding="utf-8")
            return "local action completed " + "x" * 3000

    async def model(_self, **kwargs):
        if not kwargs.get("tools"):
            return LLMResponse(content="I am Mira, the local test assistant.")
        if marker.exists():
            return LLMResponse(content="local action completed")
        return LLMResponse(
            content="",
            tool_calls=[
                ToolCall(
                    "local-call", "local_action", {"text": "executed by Windows host"}
                )
            ],
        )

    monkeypatch.setattr(LLMProvider, "chat", model)
    config = Config(
        provider="openai",
        model="test",
        api_key="test",
        base_url="http://127.0.0.1:1/v1",
    )
    config.model_registrations = [
        replace(config.model_registrations[0], model_context_window=128000)
    ]
    config_path = tmp_path / "config.toml"
    config_path.write_text(
        "[[llm.registrations]]\n"
        f'id = "{config.model_registrations[0].id}"\n'
        'provider = "openai"\nmodel = "test"\napi_key = "test"\n'
        'base_url = "http://127.0.0.1:1/v1"\nmodel_context_window = 128000\n',
        encoding="utf-8",
    )
    app = build_app_runtime(
        config,
        workspace=tmp_path / "workspace",
        features=RuntimeFeatures(enable_message_channels=False),
    )
    await app.start()
    bridge = None
    try:
        assert app.core is not None
        bridge = DesktopBridgeServer(app.core, app=app, config_path=config_path)
        bridge.service._current.service.chat_service._streaming_enabled = True
        app.core.tools.register(LocalAction(), always_on=True, external_allowed=False)
        await create_role(
            bridge,
            runtime_config={
                "dialogue_model_registration_id": config.model_registrations[0].id
            },
        )
        gateway = RemoteGateway(bridge, tmp_path / "workspace")
        events = asyncio.Queue()

        async def receive(event):
            projected = gateway.project_event(event)
            if projected is not None:
                await events.put(projected)

        bridge.service.add_event_listener(receive)
        sent = await call(
            gateway,
            "chat.send",
            {"role_id": "mira", "content": "run local action", "turn_id": "phone-turn"},
        )
        assert sent["error"] is None
        done = None
        updated_messages = None
        live_tools = {}
        async with asyncio.timeout(15):
            while done is None or updated_messages is None:
                event = await events.get()
                if event["method"] in {"chat.tool.started", "chat.tool.completed"}:
                    live_tools[event["method"]] = event["payload"]
                if event["method"] in {"chat.done", "chat.error"}:
                    assert event["method"] == "chat.done", event
                    done = event
                if event["method"] == "session.updated":
                    rows = event["payload"].get("messages", [])
                    if any(row.get("tool_chain") for row in rows):
                        updated_messages = rows
        assert marker.read_text(encoding="utf-8") == "executed by Windows host"
        page = await call(gateway, "session.messagesPage", {"role_id": "mira"})
        messages = page["payload"]["page"]["messages"]
        assert [row["content"] for row in messages] == [
            "run local action",
            "local action completed",
        ]
        assert page["payload"]["session"]["key"] == "role:mira"
        assert done["payload"]["turn_id"] == "phone-turn"
        snapshot = await call(gateway, "session.sync", {"role_id": "mira"})
        assert snapshot["error"] is None
        # The shared renderer reads argument objects even when tool details are
        # collapsed. Opening history and receiving a committed turn must agree.
        for rows in (
            messages,
            snapshot["payload"]["page"]["messages"],
            updated_messages,
        ):
            calls = [
                tool
                for row in rows
                for group in row.get("tool_chain", [])
                for tool in group["calls"]
            ]
            assert len(calls) == 1
            tool = calls[0]
            assert tool["arguments"] == {"text": "executed by Windows host"}
            assert tool["final_arguments"] == {"text": "executed by Windows host"}
            assert tool["result"] == "local action completed " + "x" * 3000
            assert set(tool) == {
                "call_id",
                "name",
                "status",
                "result",
                "arguments",
                "final_arguments",
            }
        assert live_tools["chat.tool.started"]["arguments"] == {
            "text": "executed by Windows host"
        }
        assert live_tools["chat.tool.completed"]["final_arguments"] == {
            "text": "executed by Windows host"
        }
        assert (
            live_tools["chat.tool.completed"]["result_preview"]
            == "local action completed " + "x" * 3000
        )
        assert (
            app.core.session_manager.get_or_create("role:mira").messages[-1]["content"]
            == "local action completed"
        )
    finally:
        if bridge is not None:
            await bridge.aclose()
        await app.shutdown()


async def test_search_around_and_complete_media_index_share_main_chat_isolation(
    local_bridge,
):
    """Hidden or deleted-role rows cannot consume pages or leak through navigation."""
    from conversation.service import desktop_thread_id
    from shiori_sdk.channels.threads import network_thread_id
    from core.identity import UserIdentityStore, UserIdentity, IdentityChat
    from conversation.context_scope import user_context_view

    await create_role(local_bridge)
    await create_role(local_bridge, "second")
    manager = local_bridge.runtime.session_manager
    gateway = RemoteGateway(local_bridge, manager.workspace)
    # A legitimate bound private thread remains model context, but never UI history.
    identities = UserIdentityStore(manager.workspace)
    identities._write(
        [
            UserIdentity(
                id="bound",
                plugin_id="qq",
                user_id="owner",
                scope="platform",
                account_id="",
                bound_at="2026-01-01T00:00:00+00:00",
                chats=(IdentityChat("account", "qq", "private"),),
            )
        ]
    )
    session = manager.get_or_create("role:mira")
    for index in range(55):
        session.add_message(
            "user",
            f"needle visible {index}",
            media=["old-missing.png"] if index == 0 else None,
            metadata={"thread_id": desktop_thread_id("mira")},
        )
    session.add_message(
        "assistant", "needle legacy", media=["missing-a.png", "missing-b.png"]
    )
    session.add_message(
        "user",
        "needle private",
        metadata={"thread_id": network_thread_id("mira", "qq", "private")},
    )
    session.add_message(
        "user",
        "needle group",
        metadata={"thread_id": network_thread_id("mira", "qq", "group")},
    )
    manager.save(session)
    second = manager.get_or_create("role:second")
    second.add_message("user", "needle second")
    manager.save(second)
    deleted = manager.get_or_create("role:deleted")
    deleted.add_message("user", "needle deleted role")
    manager.save(deleted)
    rows = manager._store.fetch_messages_page(session.key, limit=100)["messages"]
    assert user_context_view(manager.workspace, "mira").includes(rows[-2])
    first = await call(gateway, "session.search", {"query": "needle", "limit": 2})
    assert first["error"] is None
    assert first["payload"]["total_count"] == 57
    assert first["payload"]["has_more"] is True
    final = await call(
        gateway, "session.search", {"query": "needle", "offset": 56, "limit": 2}
    )
    assert len(final["payload"]["results"]) == 1
    assert final["payload"]["has_more"] is False
    scoped = await call(
        gateway, "session.search", {"query": "needle", "role_id": "mira", "limit": 100}
    )
    assert scoped["payload"]["total_count"] == 56
    assert {hit["role_id"] for hit in scoped["payload"]["results"]} == {"mira"}
    assert not any(
        word in json.dumps(scoped)
        for word in ("needle private", "needle group", "needle deleted")
    )
    target = rows[0]["id"]
    around = await call(
        gateway, "session.messagesAround", {"role_id": "mira", "message_id": target}
    )
    assert around["error"] is None
    assert around["payload"]["revision"] == around["payload"]["session"]["revision"]
    assert around["payload"]["around"]["target_message_id"] == target
    assert around["payload"]["around"]["total_count"] == 56
    assert any(
        row["id"] == target and row["is_target"]
        for row in around["payload"]["around"]["messages"]
    )
    for role_id, message_id in (
        ("second", target),
        ("mira", rows[-1]["id"]),
        ("mira", rows[-2]["id"]),
    ):
        refused = await call(
            gateway,
            "session.messagesAround",
            {"role_id": role_id, "message_id": message_id},
        )
        assert refused["error"] is not None
    history = await call(gateway, "session.imageHistory", {"role_id": "mira"})
    assert history["error"] is None
    items = history["payload"]["media_items"]
    assert len(items) == 2 and items[0]["message_id"] == target
    assert items[1]["message_id"] == rows[-3]["id"]
    assert [item["index"] for item in items[1]["media_items"]] == [0, 1]
    assert all(item["availability"] == "missing" for item in items[0]["media_items"])
    assert "content" not in items[0] and "role" not in items[0]
    manager._store.delete_message(target)
    missing = await call(
        gateway, "session.messagesAround", {"role_id": "mira", "message_id": target}
    )
    assert missing["error"] is not None


async def test_context_events_and_unavailable_status_are_safe_control_state(
    local_bridge,
):
    """External gates invalidate user reads without forging user busy transitions."""
    from bus.events_context import ContextWindowChanged
    from client_api.contracts.events import EVENT_MODELS, SESSION_EVENT_MODELS
    from pydantic import ValidationError

    await create_role(local_bridge)
    service = local_bridge.service._current.service
    gateway = RemoteGateway(
        local_bridge, local_bridge.runtime.session_manager.workspace
    )
    events = []
    service.add_event_listener(events.append, plugin_events=False)
    for key in ("user", "external:private-group", ""):
        await service._on_context_window_changed(
            ContextWindowChanged("role:mira", key, busy=True)
        )
    projected = [
        gateway.project_event(event)
        for event in events
        if event["method"] == "chat.context.updated"
    ]
    assert [event["payload"]["scope"] for event in projected] == [
        "user",
        "role",
        "role",
    ]
    assert projected[0]["payload"]["busy"] is True
    assert all(event["payload"]["busy"] is None for event in projected[1:])
    assert "private-group" not in json.dumps(projected)
    assert "chat.context.updated" not in SESSION_EVENT_MODELS
    with pytest.raises(ValidationError):
        EVENT_MODELS["chat.context.updated"].model_validate(
            {**projected[-1]["payload"], "busy": True}
        )
    service._on_identity_change()
    await service._change_pushes.drain()
    assert any(
        event["payload"].get("scope") == "all"
        for event in events
        if event["method"] == "chat.context.updated"
    )
    state = await call(gateway, "chat.context.status", {"role_id": "mira"})
    assert state["error"] is None
    assert state["payload"]["tokens"] is None
    assert state["payload"]["window_version"] is None
    assert state["payload"]["model_identity"] == ""
    assert not local_bridge.runtime.session_manager.get_or_create("role:mira").messages
    service.remove_event_listener(events.append)


async def test_accepted_compact_survives_waiter_loss_and_reconnect_only_reads(
    local_bridge, monkeypatch
):
    """The real request owner and role gate outlive a disconnected compact waiter."""
    from tests.backend.desktop_bridge.runtime.test_settings_requests import (
        MODEL,
        model,
        attempt,
    )
    from agent.looping.core.context_window import context_unavailable
    from core.compaction import CompactionResult
    from core.compaction_feedback import compaction_feedback

    gateway = RemoteGateway(
        local_bridge, local_bridge.runtime.session_manager.workspace
    )
    configured = await call(
        gateway,
        "settings.apply",
        attempt(
            local_bridge,
            "context-model",
            {
                "models": {
                    "create": [
                        {
                            **model(
                                MODEL, {"action": "replace", "value": "fake-secret"}
                            ),
                            "model_context_window": 128000,
                        }
                    ]
                }
            },
        ),
    )
    assert configured["error"] is None
    await create_role(
        local_bridge, runtime_config={"dialogue_model_registration_id": MODEL}
    )
    service = local_bridge.service._current.service
    from agent.provider import LLMProvider

    async def no_network(*args, **kwargs):
        raise AssertionError("context inspection must not send a provider request")

    monkeypatch.setattr(LLMProvider, "chat", no_network)
    measured = await call(gateway, "chat.context.status", {"role_id": "mira"})
    assert measured["error"] is None
    assert measured["payload"]["model_context_window"] == 128000
    assert measured["payload"]["tokens"] is not None
    started, release, finished = asyncio.Event(), asyncio.Event(), asyncio.Event()
    executions = 0
    state = context_unavailable("role:mira", "")
    state.update(
        context_key="user", model="example", model_identity="provider-secret-digest"
    )

    async def inspect(**kwargs):
        nonlocal executions
        if kwargs["compact"]:
            executions += 1
            started.set()
            await release.wait()
            state["result"] = compaction_feedback(
                CompactionResult(
                    committed=False,
                    memory_committed=True,
                    phase="failed",
                    failure_stage="window",
                    memory_version=1,
                    ownership="secret thread binding",
                ),
                RuntimeError("window changed"),
            )
        return dict(state)

    monkeypatch.setattr(service.agent_loop._reasoner.context_window, "inspect", inspect)

    def changed(event):
        if (
            event["method"] == "chat.context.updated"
            and event["payload"].get("busy") is False
        ):
            finished.set()

    service.add_event_listener(changed, plugin_events=False)
    pending = asyncio.create_task(
        call(gateway, "chat.context.compact", {"role_id": "mira"})
    )
    await asyncio.wait_for(started.wait(), 2)
    pending.cancel()
    with pytest.raises(asyncio.CancelledError):
        await pending
    busy = await call(gateway, "chat.context.status", {"role_id": "mira"})
    assert busy["error"] is None and busy["payload"]["busy"] is True
    assert busy["payload"]["model_identity"] == measured["payload"]["model_identity"]
    assert busy["payload"]["context_key"] == "user"
    local_bridge.role_store.update_role(
        "mira", runtime_patch={"dialogue_model_effort": "high"}
    )
    changed_model = await call(gateway, "chat.context.status", {"role_id": "mira"})
    assert changed_model["payload"]["busy"] is True
    assert (
        changed_model["payload"]["model_identity"] != busy["payload"]["model_identity"]
    )
    local_bridge.role_store.update_role(
        "mira", runtime_patch={"dialogue_model_effort": "none"}
    )
    refused = await call(gateway, "chat.context.compact", {"role_id": "mira"})
    assert refused["payload"]["busy"] is True and executions == 1
    release.set()
    await asyncio.wait_for(finished.wait(), 2)
    recovered = await call(gateway, "chat.context.status", {"role_id": "mira"})
    assert recovered["error"] is None
    assert recovered["payload"]["result"]["memory_committed"] is True
    assert recovered["payload"]["result"]["committed"] is False
    assert recovered["payload"]["model_identity"] == busy["payload"]["model_identity"]
    assert "secret" not in json.dumps(recovered)
    assert executions == 1
    assert not service.session_manager.get_or_create("role:mira").messages
    service.remove_event_listener(changed)
