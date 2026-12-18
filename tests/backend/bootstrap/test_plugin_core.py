"""The core provide list: what plugins receive from the core modules it provides."""

from __future__ import annotations

import asyncio
import io
import sys
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image

from agent.plugin_host import PluginKernel
from agent.plugin_host.settings import PluginGenerationSettings
from desktop_bridge.plugin_rpc.rpc import PluginRpcRegistry
from agent.core.turn_events import install_core_checks
from agent.config import resolve_config_reference
from bootstrap.plugin_core import PluginCoreInputs, plugin_core_modules
from bus.event_bus import EventBus
from core.error_context import current_session_key
from core.roles.store import RoleStore
from tests.support.plugin_kernel import host_kernel, make_kernel

_CRASH_PROBE = """\
import asyncio
import logging
from shiori_sdk.core.crash_reporting import CRASH_REPORTING

def hook(*args):
    pass

async def setup(ctx):
    reporting = ctx.require(CRASH_REPORTING)
    owner = object()
    reporting.install(
        owner, logging.NullHandler(), hook, hook,
        asyncio.get_running_loop(), hook,
    )
    ctx.effect("hooks", lambda: reporting.uninstall(owner))
    seen = reporting.session_key()
    try:
        raise RuntimeError("probe")
    except RuntimeError as error:
        frame = reporting.top_frame(error.__traceback__)
    ctx.expose((hook, frame, seen))
"""


@pytest.mark.asyncio
async def test_crash_reporting_hooks_session_and_frame(tmp_path: Path) -> None:
    """CRASH_REPORTING 接管三种进程钩子，并给出会话与插件栈帧；卸载后钩子还原。"""
    package = tmp_path / "plugins" / "crash_probe"
    (package / "backend").mkdir(parents=True)
    (package / "manifest.yaml").write_text(
        "api: 4\nsdk: '>=4.0.0 <4.3.0'\nid: crash_probe\ninject:\n  - crash_reporting\n",
        encoding="utf-8",
    )
    (package / "backend/plugin.py").write_text(_CRASH_PROBE, encoding="utf-8")
    raise_line = next(
        index
        for index, line in enumerate(_CRASH_PROBE.splitlines(), 1)
        if line.strip() == 'raise RuntimeError("probe")'
    )
    loop = asyncio.get_running_loop()
    originals = (sys.excepthook, threading.excepthook, loop.get_exception_handler())
    token = current_session_key.set("role:mira")
    kernel = make_kernel([tmp_path / "plugins"], event_bus=EventBus())
    try:
        await kernel.load_all()
        handle = kernel.view(str(package.absolute()))
        assert handle.state == "ACTIVE", handle.error
        hook, frame, seen = kernel._dependency_api("crash_probe")
        installed = (
            sys.excepthook,
            threading.excepthook,
            loop.get_exception_handler(),
        )
        assert installed == (hook, hook, hook)
        assert frame == f"plugins/crash_probe/backend/plugin.py:{raise_line}"
        assert seen == "role:mira"
    finally:
        await kernel.terminate_all(force=True)
        current_session_key.reset(token)
    restored = (sys.excepthook, threading.excepthook, loop.get_exception_handler())
    assert restored == originals


@pytest.mark.asyncio
async def test_avatars_capability_caches_into_the_host_role_store(
    tmp_path: Path,
) -> None:
    """avatars 由核心 channels 模块经 role_store 提供：插件刷新的头像写进宿主 RoleStore。"""
    image = io.BytesIO()
    Image.new("RGB", (4, 4), "red").save(image, "PNG")
    package = tmp_path / "plugins" / "avatar_probe"
    (package / "backend").mkdir(parents=True)
    (package / "manifest.yaml").write_text(
        "api: 4\nsdk: '>=4.0.0 <4.3.0'\nid: avatar_probe\ninject: [avatars]\n",
        encoding="utf-8",
    )
    (package / "backend/plugin.py").write_text(
        f"IMAGE = {image.getvalue()!r}\n"
        "from shiori_sdk.core.services import AVATARS\n"
        "async def fetch():\n"
        "    return IMAGE\n"
        "async def setup(ctx):\n"
        "    await ctx.require(AVATARS).refresh('sender', 'qq', '42', fetch)\n",
        encoding="utf-8",
    )
    role_store = RoleStore(tmp_path / "workspace")
    kernel = host_kernel(
        [tmp_path / "plugins"],
        settings=PluginGenerationSettings(workspace=tmp_path / "workspace"),
        role_store=role_store,
    )
    await kernel.load_all()
    try:
        assert [
            state["state"] for state in [view.describe() for view in kernel.views()]
        ] == ["ACTIVE"]
        assert role_store.avatars.index().sender("qq", "42") is not None
    finally:
        await kernel.terminate_all(force=True)


@pytest.mark.asyncio
async def test_scene_host_is_provided_with_the_role_store(tmp_path: Path) -> None:
    """``SCENE_HOST`` is a core key once this generation has roles and sessions."""
    package = tmp_path / "plugins" / "scene_probe"
    (package / "backend").mkdir(parents=True)
    (package / "manifest.yaml").write_text(
        "api: 4\nsdk: '>=4.0.0 <4.3.0'\nid: scene_probe\ninject: [scene_host]\n",
        encoding="utf-8",
    )
    sentinel = tmp_path / "followup.txt"
    (package / "backend/plugin.py").write_text(
        "from pathlib import Path\n"
        "from shiori_sdk.core.scene import SCENE_HOST\n"
        f"SENTINEL = Path({str(sentinel)!r})\n"
        "async def setup(ctx):\n"
        "    subject = ctx.require(SCENE_HOST).subject('role:mira', 'mira')\n"
        "    SENTINEL.write_text(subject.name if subject else '', encoding='utf-8')\n",
        encoding="utf-8",
    )
    from session.manager import SessionManager

    workspace = tmp_path / "workspace"
    role_store = RoleStore(workspace)
    role_store.create_role(
        role_id="mira", name="Mira", description="", system_prompt="stay"
    )
    kernel = host_kernel(
        [tmp_path / "plugins"],
        settings=PluginGenerationSettings(workspace=workspace),
        role_store=role_store,
        session_manager=SessionManager(workspace),
    )
    await kernel.load_all()
    try:
        assert [
            state["state"] for state in [view.describe() for view in kernel.views()]
        ] == ["ACTIVE"]
        assert sentinel.read_text(encoding="utf-8") == "Mira"
    finally:
        await kernel.terminate_all(force=True)


@pytest.mark.asyncio
async def test_scene_demand_is_reregistered_after_reload_or_re_enable(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A recreated scene service does not keep the previous generation's demand."""
    import asyncio

    from session.manager import SessionManager
    from shiori_sdk.core.conversation import (
        ConversationMessage,
        InitiatedMessageCommitted,
    )
    from shiori_sdk.core.scene import SCENE, SCENE_HOST
    from shiori_sdk.testing.packages import plugin_directory, stage_plugin_package

    from core.common.plugin_capability import BackgroundCapability
    from core.scene.host import HostSceneAdapter

    stage_plugin_package(plugin_directory("scene"), tmp_path / "plugins" / "scene")
    workspace = tmp_path / "workspace"
    role_store = RoleStore(workspace)
    role_store.create_role(role_id="mira", name="Mira", system_prompt="stay")
    bus = EventBus()
    names: list[str] = []

    def record_spawn(self, coro, *, name):
        names.append(name)
        coro.close()
        return asyncio.create_task(asyncio.sleep(0))

    monkeypatch.setattr(BackgroundCapability, "spawn_runtime", record_spawn)
    kernel = host_kernel(
        [tmp_path / "plugins"],
        settings=PluginGenerationSettings(workspace=workspace),
        role_store=role_store,
        session_manager=SessionManager(workspace),
        light_provider=SimpleNamespace(),
        light_model="light",
        conversation=SimpleNamespace(
            recent_thread_messages=lambda *_args, **_kwargs: (
                ConversationMessage(role="user", content="hi"),
            )
        ),
        event_bus=bus,
    )
    await kernel.load_all()
    host = kernel.kernel.get(SCENE_HOST)
    assert isinstance(host, HostSceneAdapter)
    event = InitiatedMessageCommitted(
        session_key="role:mira",
        channel="desktop",
        role_id="mira",
        thread_id="desktop:mira",
        assistant_response="在吗？",
        source="proactive",
    )

    def demand():
        scene = kernel.kernel.get(SCENE)
        assert scene is not None
        return scene.request(lambda role: role.id == "mira")

    try:
        dispose = demand()
        await bus.fanout(event)
        assert names == []
        host.publish()
        await bus.fanout(event)
        assert names == ["scene_awareness:role:mira"]

        await kernel.reload(
            "scene",
            values={"observation_enabled": True},
            raw_values={},
            drain_timeout=1,
        )
        await bus.fanout(event)
        assert names == ["scene_awareness:role:mira"]
        dispose = demand()
        await bus.fanout(event)
        assert len(names) == 2

        for enabled in (False, True):
            await kernel.set_enabled(
                "scene",
                values={"enabled": enabled},
                raw_values={},
                drain_timeout=1,
            )
        await bus.fanout(event)
        assert len(names) == 2
        dispose = demand()
        await bus.fanout(event)
        assert len(names) == 3
        dispose()
    finally:
        await kernel.terminate_all(force=True)


def test_core_module_provide_failure_aborts_startup(tmp_path: Path) -> None:
    """§8.5：核心模块自身 provide 失败时整个启动失败，不像插件 setup 失败那样记为 FAILED。"""

    class CoreServiceBroken(RuntimeError):
        pass

    def broken_core_module(provide: object) -> None:
        raise CoreServiceBroken("核心服务初始化失败")

    bus = EventBus()
    rpc = PluginRpcRegistry(bus)
    with pytest.raises(CoreServiceBroken):
        _ = PluginKernel(
            [tmp_path],
            settings=PluginGenerationSettings(),
            core=(
                *plugin_core_modules(
                    PluginCoreInputs(
                        plugin_dirs=(tmp_path,),
                        event_bus=bus,
                        rpc=rpc,
                        workspace=None,
                        tools=None,
                        role_store=None,
                        session_manager=None,
                        role_runtime_registry=None,
                        provider=None,
                        model=None,
                        light_provider=None,
                        light_model=None,
                        external_turns=None,
                        background_results=None,
                        http=None,
                        process_resources=None,
                    )
                ),
                broken_core_module,
            ),
            core_checks=install_core_checks,
            communication=rpc.communication,
            resolve_reference=resolve_config_reference,
        )


@pytest.mark.asyncio
async def test_scene_observation_retains_runtime_for_delayed_consumer(
    tmp_path: Path,
) -> None:
    """Scene consumers can start retained work after the original turn releases."""
    from bootstrap.runtime.generations import RuntimeCandidate
    from core.common.runtime_scope import bind_runtime
    from core.common.runtime_tasks import create_runtime_task
    from session.manager import SessionManager
    from shiori_sdk.core.conversation import (
        ConversationMessage,
        InitiatedMessageCommitted,
    )
    from shiori_sdk.core.scene import SCENE, SCENE_HOST
    from shiori_sdk.testing.packages import plugin_directory, stage_plugin_package

    stage_plugin_package(plugin_directory("scene"), tmp_path / "plugins" / "scene")
    workspace = tmp_path / "workspace"
    roles = RoleStore(workspace)
    roles.create_role(role_id="mira", name="Mira", system_prompt="stay")
    bus = EventBus()
    kernel = host_kernel(
        [tmp_path / "plugins"],
        settings=PluginGenerationSettings(workspace=workspace),
        role_store=roles,
        session_manager=SessionManager(workspace),
        light_provider=SimpleNamespace(),
        light_model="light",
        conversation=SimpleNamespace(
            recent_thread_messages=lambda *args, **kwargs: (
                ConversationMessage(role="user", content="hi"),
            )
        ),
        event_bus=bus,
    )
    await kernel.load_all()
    candidate = RuntimeCandidate(
        generation=1, core=SimpleNamespace(), config=SimpleNamespace()
    )
    parent = candidate.acquire()
    proceed = asyncio.Event()
    children = []

    async def delayed_observation(*args, **kwargs):
        await proceed.wait()
        child = create_runtime_task(
            asyncio.sleep(0, result="cg-started"), name="cg-consumer"
        )
        children.append(child)
        await child

    try:
        scene = kernel.kernel.get(SCENE)
        scene.request(lambda role: role.id == "mira")
        # Keep real setup, background capability, and lease ownership; isolate model I/O.
        scene._controller._run = delayed_observation
        kernel.kernel.get(SCENE_HOST).publish()
        with bind_runtime(parent):
            await bus.fanout(
                InitiatedMessageCommitted(
                    session_key="role:mira",
                    channel="desktop",
                    role_id="mira",
                    thread_id="desktop:mira",
                    assistant_response="hi",
                    source="proactive",
                )
            )
        observation = scene._controller.tasks["role:mira"]
        await parent.release()
        proceed.set()
        await observation
        assert len(children) == 1
        assert children[0].result() == "cg-started"
        await asyncio.sleep(0)
        await asyncio.sleep(0)
        assert candidate.references == 0
    finally:
        proceed.set()
        await parent.release()
        await kernel.terminate_all(force=True)
