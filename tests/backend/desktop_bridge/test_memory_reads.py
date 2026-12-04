"""Provider replacement, role ownership and real RPC gate regression coverage."""

import asyncio
from types import SimpleNamespace

import pytest

from agent.plugin_host.call_gate import PluginCallGate
from bus.event_bus import EventBus
from core.roles import RoleStore
from desktop_bridge.memory_reads import MEMORY_READ_METHODS, MemoryReadAdapter
from desktop_bridge.method_policy import MethodPolicy
from desktop_bridge.plugin_rpc.rpc import PluginRpcRegistry
from shiori_sdk.rpc import Concurrency, PluginRpcError


@pytest.fixture
def memory(tmp_path):
    roles = RoleStore(tmp_path)
    role = roles.create_role(name="Memory role", system_prompt="Remember")
    view = SimpleNamespace(
        state="ACTIVE",
        plugin_id="provider",
        activation_token="activation-one",
        record=SimpleNamespace(manifest=SimpleNamespace(provides=["memory_engine"])),
    )
    kernel = SimpleNamespace(
        views=lambda: [view], kernel=SimpleNamespace(get=lambda _: object())
    )
    registry = PluginRpcRegistry[MethodPolicy](EventBus())
    gate = PluginCallGate("provider")
    calls = []

    async def read(payload):
        calls.append(payload)
        return {
            "role_id": payload["role_id"],
            "status": "ready",
            "items": [],
            "total": 0,
        }

    policy = MethodPolicy(concurrency=Concurrency.MUTATION, admission_exempt=True)
    for method in MEMORY_READ_METHODS:
        registry.register(f"provider.{method}", "provider", gate.guard(read), policy)
    adapter = MemoryReadAdapter(lambda: kernel, lambda: registry, lambda: 4, roles)
    request = {
        "role_id": role.id,
        "provider_revision": adapter.provider()["provider_revision"],
    }
    return SimpleNamespace(
        adapter=adapter,
        roles=roles,
        role=role,
        view=view,
        registry=registry,
        gate=gate,
        calls=calls,
        policy=policy,
        request=request,
    )


async def test_preserves_registered_policy_and_real_call_gate_without_injecting_filters(
    memory,
):
    prepared = memory.adapter.prepare("roles.memory.semantic.list", memory.request)
    assert prepared.policy is memory.policy
    result = await prepared.execute()
    assert result["items"] == []
    assert memory.calls == [{"role_id": memory.role.id}]
    memory.gate.seal()
    with pytest.raises(PluginRpcError, match="正在重载"):
        await prepared.execute()
    assert len(memory.calls) == 1


async def test_replacement_after_admission_rejects_without_calling_successor(memory):
    prepared = memory.adapter.prepare("roles.memory.semantic.list", memory.request)
    memory.view.activation_token = "activation-two"
    assert (
        memory.adapter.provider()["provider_revision"]
        != memory.request["provider_revision"]
    )
    with pytest.raises(PluginRpcError) as changed:
        await prepared.execute()
    assert changed.value.code == "memory_provider_changed"
    assert memory.calls == []


async def test_inflight_read_cannot_publish_after_provider_or_role_loss(memory):
    started, finish = asyncio.Event(), asyncio.Event()

    async def delayed(payload):
        started.set()
        await finish.wait()
        return {
            "role_id": payload["role_id"],
            "status": "ready",
            "items": [],
            "total": 0,
        }

    method = "provider.roles.memory.semantic.list"
    memory.registry.unregister(method)
    memory.registry.register(
        method, "provider", memory.gate.guard(delayed), memory.policy
    )
    prepared = memory.adapter.prepare("roles.memory.semantic.list", memory.request)
    work = asyncio.create_task(prepared.execute())
    await started.wait()
    memory.view.activation_token = "activation-two"
    finish.set()
    with pytest.raises(PluginRpcError) as changed:
        await work
    assert changed.value.code == "memory_provider_changed"
    assert memory.gate.in_flight == 0

    prepared = memory.adapter.prepare(
        "roles.memory.semantic.list",
        {
            **memory.request,
            "provider_revision": memory.adapter.provider()["provider_revision"],
        },
    )
    memory.roles.delete_role(memory.role.id)
    with pytest.raises(ValueError, match="角色不存在"):
        await prepared.execute()


def test_provider_disabled_failure_and_unsupported_are_distinct(memory):
    memory.view.state = "DISABLED"
    assert memory.adapter.provider()["status"] == "disabled"
    memory.view.state = "FAILED"
    memory.view.error = RuntimeError("secret credentials")
    assert memory.adapter.provider()["status"] == "error"
    assert "secret" not in memory.adapter.provider()["error"]
    memory.view.state = "ACTIVE"
    memory.registry.unregister("provider.roles.memory.documents")
    assert memory.adapter.provider()["status"] == "unsupported"
    with pytest.raises(PluginRpcError):
        memory.adapter.prepare("roles.memory.semantic.list", memory.request)


async def test_private_rpc_failure_is_not_empty_memory_success(memory):
    async def broken(_payload):
        raise RuntimeError("provider failed")

    method = "provider.roles.memory.semantic.list"
    memory.registry.unregister(method)
    memory.registry.register(
        method, "provider", memory.gate.guard(broken), memory.policy
    )
    prepared = memory.adapter.prepare("roles.memory.semantic.list", memory.request)
    with pytest.raises(RuntimeError, match="provider failed"):
        await prepared.execute()
