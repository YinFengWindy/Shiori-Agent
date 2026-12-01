"""The public gateway admits owner chat without exposing desktop authority."""

import asyncio
import json

import pytest

from client_api.gateway import RemoteGateway


async def create_role(bridge, role_id="mira", **extra):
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


async def call(gateway, method, payload=None, **kwargs):
    return await gateway.invoke(
        {"id": "phone", "method": method, "payload": payload or {}},
        authorize=kwargs.get("authorize", lambda: None),
    )


async def test_public_dtos_do_not_leak_configuration_or_external_history(local_bridge):
    await create_role(local_bridge, runtime_config={"secret": "private config"})
    gateway = RemoteGateway(
        local_bridge, local_bridge.runtime.session_manager.workspace
    )
    roles = await call(gateway, "roles.list")
    assert roles["error"] is None and roles["payload"]["roles"][0]["id"] == "mira"
    assert "private" not in json.dumps(roles)
    session = local_bridge.runtime.session_manager.get_or_create("role:mira")
    session.metadata["token"] = "session-secret"
    session.add_message(
        "user", "desktop hello", metadata={"private_field": "message-secret"}
    )
    session.add_message(
        "assistant",
        "desktop reply",
        reasoning_content="public thought",
        metadata={
            "streamed_reply": True,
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
            "payload": {
                "session": {"key": "role:mira", "metadata": session.metadata},
                "messages": session.messages,
            },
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
        assert reply["metadata"]["turn_metrics"] == {
            "total_tokens": 321,
            "thinking_duration_ms": 40,
        }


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
        assert (await call(gateway, method, payload))["error"][
            "code"
        ] == "invalid_request"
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
            return "local action completed"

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
        async with asyncio.timeout(15):
            while done is None or updated_messages is None:
                event = await events.get()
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
            assert set(tool) == {
                "call_id",
                "name",
                "status",
                "result",
                "arguments",
                "final_arguments",
            }
        assert (
            app.core.session_manager.get_or_create("role:mira").messages[-1]["content"]
            == "local action completed"
        )
    finally:
        if bridge is not None:
            await bridge.aclose()
        await app.shutdown()
