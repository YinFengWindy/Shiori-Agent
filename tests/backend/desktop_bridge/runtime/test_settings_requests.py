"""Real local/paired settings share persistence, recovery and model-reference ownership."""

import asyncio
import json
import tomllib

import pytest

from client_api.caller import ClientCaller
from client_api.gateway import RemoteGateway
from desktop_bridge.model_connection_probe import probe_model_connection
from desktop_bridge.operation_context import PROCESS_EPOCH
from tests.backend.client_api.test_gateway import call

MODEL = "00000000-0000-4000-8000-000000000001"
OTHER = "00000000-0000-4000-8000-000000000002"


def model(identifier, credential=None):
    return {
        "id": identifier,
        "provider": "openai",
        "base_url": "https://example.invalid/v1",
        "model": "example",
        "credential": credential or {"action": "clear"},
    }


def attempt(bridge, identity, patch):
    return {
        "operation_id": identity,
        "expected_epoch": PROCESS_EPOCH,
        "expected_generation": bridge.service.app.generation,
        "patch": patch,
    }


async def test_settings_credentials_scoped_receipts_and_safe_publication(
    local_bridge, monkeypatch
):
    gateway = RemoteGateway(local_bridge, local_bridge.role_store.workspace)
    runtime = local_bridge.service
    events = []
    runtime.add_event_listener(events.append, plugin_events=False)
    monkeypatch.setenv("A56_RUNTIME_KEY", "fake-runtime-key")
    initial = await call(gateway, "settings.read")
    assert initial["error"] is None
    assert initial["payload"]["advanced"]["max_iterations"] == 10
    payload = attempt(
        local_bridge,
        "create",
        {
            "models": {
                "create": [
                    model(MODEL, {"action": "replace", "value": "${A56_RUNTIME_KEY}"})
                ]
            }
        },
    )
    first = await call(gateway, "settings.apply", payload)
    assert first["error"] is None
    private_request = {
        "id": "edit-model",
        "method": "models.credential.readLocal",
        "payload": {
            "id": MODEL,
            "expected_epoch": PROCESS_EPOCH,
            "expected_generation": runtime.app.generation,
        },
    }
    local_read = await local_bridge.invoke(
        private_request, caller=ClientCaller.local_owner()
    )
    assert local_read.error is None
    assert local_read.payload == {"credential": "${A56_RUNTIME_KEY}"}
    denied = await call(gateway, private_request["method"], private_request["payload"])
    assert denied["error"]["code"] == "forbidden" and denied["payload"] == {}
    internal = await local_bridge.invoke(private_request)
    assert (
        internal.error is not None
        and internal.error.code == "forbidden"
        and internal.payload == {}
    )
    stale = await local_bridge.invoke(
        {
            **private_request,
            "payload": {**private_request["payload"], "expected_generation": 0},
        },
        caller=ClientCaller.local_owner(),
    )
    assert (
        stale.error is not None
        and stale.error.code == "runtime_generation_conflict"
        and stale.payload == {}
    )
    read = await call(gateway, "settings.read")
    assert read["payload"]["models"][0]["credential"] == {
        "kind": "reference",
        "configured": True,
        "available": True,
    }
    assert all(
        secret not in json.dumps([read, events])
        for secret in ("A56_RUNTIME_KEY", "fake-runtime-key")
    )
    assert events[-1]["method"] == "runtime.applied"
    assert set(events[-1]["payload"]) == {"epoch", "generation", "changed"}
    # Memo lookup precedes deriving a now-invalid duplicate create and generation checks.
    replay = await call(gateway, "settings.apply", payload)
    assert replay["payload"] == first["payload"] and replay["error"] is None
    query = {"operation_id": "create", "expected_epoch": PROCESS_EPOCH}
    receipt = await call(gateway, "settings.operation", query)
    assert receipt["payload"]["found"] is True
    local_query = await local_bridge.invoke(
        {"id": "local-query", "method": "settings.operation", "payload": query},
        caller=ClientCaller.local_owner(),
    )
    assert local_query.payload["found"] is False
    old = await call(
        gateway, "settings.operation", {**query, "expected_epoch": "previous-process"}
    )
    assert old["payload"]["found"] is False
    rejected = await call(
        gateway,
        "settings.apply",
        {
            **attempt(local_bridge, "stale", {"advanced": {"max_iterations": 11}}),
            "expected_epoch": "previous-process",
        },
    )
    assert rejected["error"]["details"] == {"request_outcome": "rejected"}
    keep = await call(
        gateway,
        "settings.apply",
        attempt(
            local_bridge,
            "keep",
            {
                "models": {
                    "update": [
                        {
                            "id": MODEL,
                            "patch": {
                                "model": "edited",
                                "credential": {"action": "keep"},
                            },
                        }
                    ]
                },
                "advanced": {"max_iterations": 0},
            },
        ),
    )
    assert keep["error"] is None
    assert runtime.app.config.max_iterations == 0
    assert (
        tomllib.loads(runtime.settings.config_text)["llm"]["registrations"][0][
            "api_key"
        ]
        == "${A56_RUNTIME_KEY}"
    )
    cleared = await call(
        gateway,
        "settings.apply",
        attempt(
            local_bridge,
            "clear",
            {
                "models": {
                    "update": [
                        {"id": MODEL, "patch": {"credential": {"action": "clear"}}}
                    ]
                }
            },
        ),
    )
    assert cleared["error"] is None
    assert (
        tomllib.loads(runtime.settings.config_text)["llm"]["registrations"][0][
            "api_key"
        ]
        == ""
    )
    runtime.remove_event_listener(events.append)


async def test_removal_rechecks_live_references_after_prepare_and_preserves_moved_slots(
    local_bridge, monkeypatch
):
    gateway = RemoteGateway(local_bridge, local_bridge.role_store.workspace)
    registered = await call(
        gateway,
        "settings.apply",
        attempt(
            local_bridge, "models", {"models": {"create": [model(MODEL), model(OTHER)]}}
        ),
    )
    assert registered["error"] is None
    store = local_bridge.role_store
    store.create_role(
        role_id="first",
        name="First",
        system_prompt="role",
        runtime_config={"dialogue_model_registration_id": MODEL},
    )
    plan = await call(gateway, "models.removalPlan", {"id": MODEL})
    assert plan["payload"]["references"] == [
        {"role_id": "first", "role_name": "First", "slot": "dialogue"}
    ]
    removal = {
        "models": {
            "remove": [
                {
                    "id": MODEL,
                    "confirmed_references": [{"role_id": "first", "slot": "dialogue"}],
                }
            ]
        }
    }
    started, release = asyncio.Event(), asyncio.Event()
    original_prepare = local_bridge.service.app.prepare

    async def prepare(*args, **kwargs):
        candidate = await original_prepare(*args, **kwargs)
        started.set()
        await release.wait()
        return candidate

    monkeypatch.setattr(local_bridge.service.app, "prepare", prepare)
    saving = asyncio.create_task(
        call(gateway, "settings.apply", attempt(local_bridge, "remove", removal))
    )
    await asyncio.wait_for(started.wait(), 2)
    store.create_role(
        role_id="new",
        name="New",
        system_prompt="role",
        runtime_config={"visual_model_registration_id": MODEL},
    )
    release.set()
    refused = await saving
    assert refused["error"] is not None
    assert {
        item.id for item in local_bridge.service.app.config.model_registrations
    } == {MODEL, OTHER}
    # The old confirmation must not clear a slot moved to a different model.
    store.update_role("first", runtime_patch={"dialogue_model_registration_id": OTHER})
    removal["models"]["remove"][0]["confirmed_references"].append(
        {"role_id": "new", "slot": "visual"}
    )
    saved = await call(
        gateway, "settings.apply", attempt(local_bridge, "remove-confirmed", removal)
    )
    assert saved["error"] is None
    assert (
        store.get_role("first").runtime_config["dialogue_model_registration_id"]
        == OTHER
    )
    assert store.get_role("new").runtime_config["visual_model_registration_id"] == ""
    invalid = await call(
        gateway,
        "roles.update",
        {"role_id": "new", "runtime_patch": {"visual_model_registration_id": MODEL}},
    )
    assert invalid["error"] is not None
    created = await call(
        gateway,
        "roles.create",
        {
            "role_id": "invalid",
            "name": "Invalid",
            "system_prompt": "role",
            "runtime_patch": {"dialogue_model_registration_id": MODEL},
        },
    )
    assert created["error"] is not None and store.get_role("invalid") is None


async def test_accepted_settings_save_survives_request_waiter_loss(
    local_bridge, monkeypatch
):
    gateway = RemoteGateway(local_bridge, local_bridge.role_store.workspace)
    started, release, published = asyncio.Event(), asyncio.Event(), asyncio.Event()
    runtime = local_bridge.service
    original_prepare = runtime.app.prepare

    async def prepare(*args, **kwargs):
        candidate = await original_prepare(*args, **kwargs)
        started.set()
        await release.wait()
        return candidate

    def observed(event):
        if event.get("method") == "runtime.applied":
            published.set()

    runtime.add_event_listener(observed, plugin_events=False)
    monkeypatch.setattr(runtime.app, "prepare", prepare)
    pending = asyncio.create_task(
        call(
            gateway,
            "settings.apply",
            attempt(local_bridge, "lost", {"streaming_enabled": True}),
        )
    )
    await asyncio.wait_for(started.wait(), 2)
    pending.cancel()
    with pytest.raises(asyncio.CancelledError):
        await pending
    release.set()
    await asyncio.wait_for(published.wait(), 2)
    receipt = await call(
        gateway,
        "settings.operation",
        {"operation_id": "lost", "expected_epoch": PROCESS_EPOCH},
    )
    assert receipt["payload"]["found"] is True
    assert runtime.app.config.desktop_streaming_enabled is True
    runtime.remove_event_listener(observed)


async def test_unsaved_probe_scrubs_replacement_and_always_closes(
    local_bridge, monkeypatch
):
    gateway = RemoteGateway(local_bridge, local_bridge.role_store.workspace)
    key, closed = "fake-unsaved-secret", []
    original = local_bridge.service.settings.config_text

    class Provider:
        async def chat(self, **kwargs):
            raise RuntimeError(f"echo {key}")

        async def aclose(self):
            closed.append(True)

    async def probe(payload):
        assert payload["api_key"] == key
        return await probe_model_connection(
            payload, provider_factory=lambda **kwargs: Provider()
        )

    monkeypatch.setattr(
        "desktop_bridge.runtime.settings_requests.probe_model_connection", probe
    )
    result = await call(
        gateway,
        "models.test",
        {
            "provider": "openai",
            "base_url": "https://example.invalid/v1",
            "model": "unsaved",
            "credential": {"action": "replace", "value": key},
        },
    )
    assert result["error"] is None and result["payload"]["ok"] is False
    assert key not in json.dumps(result) and closed == [True]
    assert local_bridge.service.settings.config_text == original


async def test_model_removal_commit_failure_restores_config_and_role_bindings(
    local_bridge, monkeypatch
):
    from desktop_bridge import config_transaction

    gateway = RemoteGateway(local_bridge, local_bridge.role_store.workspace)
    registered = await call(
        gateway,
        "settings.apply",
        attempt(local_bridge, "register", {"models": {"create": [model(MODEL)]}}),
    )
    assert registered["error"] is None
    store = local_bridge.role_store
    role = store.create_role(
        role_id="role",
        name="Role",
        system_prompt="role",
        runtime_config={"dialogue_model_registration_id": MODEL},
    )
    settings = local_bridge.service.settings
    before = settings.config_text
    save = config_transaction.atomic_save_json

    def fail_commit(path, value, **kwargs):
        if value["state"] == "committed":
            raise OSError("controlled journal failure")
        return save(path, value, **kwargs)

    monkeypatch.setattr(config_transaction, "atomic_save_json", fail_commit)
    payload = attempt(
        local_bridge,
        "failed-removal",
        {
            "models": {
                "remove": [
                    {
                        "id": MODEL,
                        "confirmed_references": [
                            {"role_id": role.id, "slot": "dialogue"}
                        ],
                    }
                ]
            }
        },
    )
    result = await call(gateway, "settings.apply", payload)
    assert result["error"] is not None
    assert (
        settings.config_text
        == settings.transaction.config_path.read_text(encoding="utf-8")
        == before
    )
    assert store.get_role(role.id).to_dict() == role.to_dict()
    receipt = await call(
        gateway,
        "settings.operation",
        {"operation_id": "failed-removal", "expected_epoch": PROCESS_EPOCH},
    )
    assert receipt["payload"]["found"] is False


async def test_prepare_failure_cannot_echo_new_credential_or_claim_rejection(
    local_bridge, monkeypatch
):
    gateway = RemoteGateway(local_bridge, local_bridge.role_store.workspace)
    secret = "fake-new-sensitive-value"
    monkeypatch.setenv("A56_NEW_KEY", secret)

    class UpstreamError(RuntimeError):
        code = secret

        def to_details(self):
            return {"request_outcome": "rejected", "detail": secret}

    async def prepare(*args, **kwargs):
        raise UpstreamError(f"adapter exposed {secret}")

    monkeypatch.setattr(local_bridge.service.app, "prepare", prepare)
    result = await call(
        gateway,
        "settings.apply",
        attempt(
            local_bridge,
            "failed",
            {
                "models": {
                    "create": [
                        model(MODEL, {"action": "replace", "value": "${A56_NEW_KEY}"})
                    ]
                }
            },
        ),
    )
    assert result["error"] is not None
    assert result["error"]["code"] == "runtime_apply_failed"
    assert secret not in json.dumps(result)
    assert "request_outcome" not in result["error"]["details"]
    assert local_bridge.service.app.config.model_registrations == []
