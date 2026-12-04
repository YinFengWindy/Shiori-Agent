from __future__ import annotations

import json
import asyncio
import logging
import socket as socket_module
import subprocess
import sys
from pathlib import Path
from textwrap import dedent
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

import main as app_main


async def test_websocket_owner_eof_stops_runtime_and_releases_workspace(tmp_path):
    """A network peer may leave; only the owning process pipe ends the runtime."""
    from websockets.asyncio.client import connect
    from websockets.exceptions import ConnectionClosed
    from bootstrap.workspace_lock import WorkspaceRuntimeLock
    import httpx

    with socket_module.socket() as port_reservation:
        port_reservation.bind(("127.0.0.1", 0))
        remote_port = port_reservation.getsockname()[1]

    config = tmp_path / "config.toml"
    config.write_text("[llm]\nregistrations = []\n", encoding="utf-8")
    workspace = tmp_path / "workspace"
    probe = (
        "import main, bootstrap.tools, sys\n"
        "bootstrap.tools._resolve_plugin_dirs = lambda _: []\n"
        "sys.exit(main.main(sys.argv[1:]))\n"
    )
    process = await asyncio.create_subprocess_exec(
        sys.executable,
        "-c",
        probe,
        "bridge",
        "--transport",
        "websocket",
        "--config",
        str(config),
        "--workspace",
        str(workspace),
        cwd=Path(app_main.__file__).parent,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stderr = asyncio.create_task(process.stderr.read())
    try:
        ready = json.loads(await asyncio.wait_for(process.stdout.readline(), 15))
        endpoint = ready["payload"]
        async with connect(endpoint["url"], proxy=None) as socket:
            await socket.send(json.dumps({"type": "auth", "token": endpoint["token"]}))
            assert json.loads(await socket.recv())["type"] == "ready"
            events = []

            async def request(request_id, method, payload=None):
                await socket.send(
                    json.dumps(
                        {
                            "id": request_id,
                            "method": method,
                            "payload": payload or {},
                        }
                    )
                )
                async with asyncio.timeout(5):
                    while True:
                        frame = json.loads(await socket.recv())
                        if frame["type"] == "response" and frame["id"] == request_id:
                            assert frame["method"] == method
                            assert frame.get("error") is None, frame
                            return frame["payload"]
                        assert frame["type"] == "event", frame
                        events.append(frame)

            assert (await request("health", "health"))["ok"] is True
            initial = await request("remote", "remote.status")
            assert initial["enabled"] is False
            assert initial["listener_state"] == "disabled"
            configured = await request(
                "remote-enable",
                "remote.configure",
                {
                    "operation_id": "enable-remote-for-eof",
                    "expected_epoch": initial["epoch"],
                    "expected_revision": initial["revision"],
                    "patch": {
                        "enabled": True,
                        "public_origin": "https://phone.example.com",
                        "port": remote_port,
                    },
                },
            )
            assert configured["applied"] is True
            assert configured["operation_id"] == "enable-remote-for-eof"
            assert configured["epoch"] == initial["epoch"]

            def listener_settled():
                return any(
                    event["method"] == "remote.updated"
                    and event["payload"]
                    == {
                        "epoch": initial["epoch"],
                        "revision": configured["revision"],
                        "reason": "listener",
                    }
                    for event in events
                )

            # Configure acknowledges persistence before the process owner finishes
            # listener startup. The actual event, then status, establishes readiness.
            async with asyncio.timeout(5):
                while not listener_settled():
                    event = json.loads(await socket.recv())
                    assert event["type"] == "event", event
                    events.append(event)
            listening = await request("remote-listening", "remote.status")
            assert listening["enabled"] is True
            assert listening["port"] == remote_port
            assert listening["listener_state"] == "listening"
            assert listening["error"] is None
        assert process.returncode is None
        async with connect(endpoint["url"], proxy=None) as remaining:
            await remaining.send(
                json.dumps({"type": "auth", "token": endpoint["token"]})
            )
            assert json.loads(await remaining.recv())["type"] == "ready"
            process.stdin.close()
            with pytest.raises(ConnectionClosed):
                async with asyncio.timeout(5):
                    while True:
                        event = json.loads(await remaining.recv())
                        assert event["type"] == "event", event
        assert await asyncio.wait_for(process.wait(), 10) == 0
        assert endpoint["token"].encode() not in await stderr
        async with httpx.AsyncClient(trust_env=False) as client:
            with pytest.raises(httpx.ConnectError):
                await client.get(f"http://127.0.0.1:{remote_port}/api/session")
        with WorkspaceRuntimeLock(workspace):
            pass
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
        await stderr


@pytest.fixture(autouse=True)
def _restore_root_logging():
    """Undoes the process-wide logging setup that ``main``/``serve_bridge`` do.

    Both point the root logger at whatever ``sys.stderr`` is at call time. Run
    in-process, that is pytest's session-wide capture stream: the handler would
    outlive the test, and every later log record — including those emitted by
    background threads of unrelated tests — would be written into the stream
    pytest is concurrently snapshotting and truncating.
    """
    root = logging.getLogger()
    handlers, level = list(root.handlers), root.level
    yield
    root.handlers[:] = handlers
    root.setLevel(level)


@pytest.mark.parametrize("initial_encoding", ["utf-8", "cp936"])
def test_bridge_keeps_dependency_prints_off_protocol_pipe(
    tmp_path: Path, initial_encoding: str
):
    """Exercise the real stdio writer with noisy runtime stages and a worker thread."""
    config_path = tmp_path / "config.toml"
    config_path.write_text("", encoding="utf-8")
    probe = dedent("""
        import asyncio
        import json
        import sys
        from types import SimpleNamespace
        import main
        from desktop_bridge.config_transaction import ConfigTransaction
        from desktop_bridge.server import DesktopBridgeServer

        sys.stdin.reconfigure(encoding=sys.argv[2])
        sys.stdout.reconfigure(encoding=sys.argv[2])
        sys.stderr.reconfigure(encoding=sys.argv[2])
        protocol_output = sys.stdout

        def recover(self):
            print("recovery: 配置恢复")

        def load(*args, **kwargs):
            print("config: 配置加载")
            return object()

        async def start():
            print({("channel_status",): None}.keys(), {("ncs",): None}.keys())
            await asyncio.to_thread(print, "thread: 后台线程")

        async def shutdown():
            await asyncio.to_thread(print, "shutdown: 关闭通道")

        def build(*args, **kwargs):
            print("construction: 创建运行时")
            return SimpleNamespace(core=object(), start=start, shutdown=shutdown)

        class Server(DesktopBridgeServer):
            def __init__(self, *args, **kwargs):
                print("server: 创建服务")

            async def aclose(self):
                pass

            def set_remote_access(self, controller):
                pass

            async def serve_streams(self, *, read_line, write_payload):
                request = json.loads(await read_line())
                await asyncio.to_thread(print, "runtime: 请求处理")
                await write_payload({
                    "id": request["id"], "type": "response",
                    "method": request["method"], "payload": {"name": "栞"},
                })
                await write_payload({
                    "id": "event-1", "type": "event",
                    "method": "chat.event", "payload": {"text": "你好"},
                })

        ConfigTransaction.recover = recover
        main.Config.load = load
        main.build_app_runtime = build
        main.DesktopBridgeServer = Server
        async def remote_noop(*args, **kwargs):
            pass

        main.RemoteAccessController = lambda *args: SimpleNamespace(
            start=remote_noop, aclose=remote_noop, handle=remote_noop,
        )
        assert main.main(["bridge", "--config", sys.argv[1], "--workspace", sys.argv[3]]) == 0
        assert sys.stdout is protocol_output
        """)
    result = subprocess.run(
        [
            sys.executable,
            "-c",
            probe,
            str(config_path),
            initial_encoding,
            str(tmp_path / "workspace"),
        ],
        cwd=Path(app_main.__file__).parent,
        input=(
            json.dumps({"id": "settings-1", "method": "settings.read"}) + "\n"
        ).encode("utf-8"),
        capture_output=True,
        timeout=30,
    )

    stderr = result.stderr.decode("utf-8")
    assert result.returncode == 0, stderr
    frames = [json.loads(line) for line in result.stdout.decode("utf-8").splitlines()]
    assert frames == [
        {
            "id": "settings-1",
            "type": "response",
            "method": "settings.read",
            "payload": {"name": "栞"},
        },
        {
            "id": "event-1",
            "type": "event",
            "method": "chat.event",
            "payload": {"text": "你好"},
        },
    ]
    for diagnostic in (
        "recovery: 配置恢复",
        "config: 配置加载",
        "construction: 创建运行时",
        "dict_keys([('channel_status',)]) dict_keys([('ncs',)])",
        "thread: 后台线程",
        "server: 创建服务",
        "runtime: 请求处理",
        "shutdown: 关闭通道",
    ):
        assert diagnostic in stderr


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "failure_stage",
    [
        "recovery",
        "config",
        "build",
        "start",
        "serve",
        "remote_close",
        "bridge_close",
        "shutdown",
    ],
)
async def test_bridge_restores_stdout_and_propagates_failures(
    failure_stage: str,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
):
    original_stdout = sys.stdout
    stages: list[str] = []

    def enter(stage):
        stages.append(stage)
        print(stage)
        if stage == failure_stage:
            raise RuntimeError(f"failed {stage}")

    async def start():
        enter("start")

    async def shutdown():
        enter("shutdown")

    async def serve_stdio(**kwargs):
        enter("serve")

    async def remote_close():
        enter("remote_close")

    async def bridge_close():
        enter("bridge_close")

    def build(*args, **kwargs):
        enter("build")
        return SimpleNamespace(core=object(), start=start, shutdown=shutdown)

    monkeypatch.setattr(
        "desktop_bridge.config_transaction.ConfigTransaction.recover",
        lambda self: enter("recovery"),
    )
    monkeypatch.setattr(
        app_main.Config, "load", lambda *args, **kwargs: enter("config")
    )
    monkeypatch.setattr(app_main, "build_app_runtime", build)
    monkeypatch.setattr(
        app_main,
        "DesktopBridgeServer",
        lambda *args, **kwargs: SimpleNamespace(
            serve_stdio=serve_stdio, aclose=bridge_close, set_remote_access=Mock()
        ),
    )
    monkeypatch.setattr(
        app_main,
        "RemoteAccessController",
        lambda *args: SimpleNamespace(
            start=AsyncMock(), aclose=remote_close, handle=AsyncMock()
        ),
    )

    with pytest.raises(RuntimeError, match=f"failed {failure_stage}"):
        await app_main.serve_bridge(workspace=tmp_path)

    assert sys.stdout is original_stdout
    captured = capsys.readouterr()
    assert captured.out == ""
    assert captured.err.splitlines() == stages
    if failure_stage in {"start", "serve", "remote_close", "bridge_close", "shutdown"}:
        assert stages[-1] == "shutdown"
    if failure_stage in {"remote_close", "bridge_close"}:
        assert stages[-3:] == ["remote_close", "bridge_close", "shutdown"]


def test_main_help_prints_usage(capsys: pytest.CaptureFixture[str]):
    with pytest.raises(SystemExit) as exc_info:
        app_main.main(["--help"])

    assert exc_info.value.code == 0
    assert "bridge" in capsys.readouterr().out


def test_main_accepts_desktop_as_bridge_alias(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
):
    config_path = tmp_path / "config.toml"
    config_path.write_text("", encoding="utf-8")
    serve_bridge = AsyncMock()
    monkeypatch.setattr(app_main, "serve_bridge", serve_bridge)

    exit_code = app_main.main(["desktop", "--config", str(config_path)])

    assert exit_code == 0
    serve_bridge.assert_awaited_once_with(str(config_path), None)


@pytest.mark.asyncio
async def test_bridge_passes_the_explicit_workspace(
    tmp_path, monkeypatch, capsys: pytest.CaptureFixture[str]
):
    # serve_bridge reconfigures sys.stderr to strict UTF-8; capsys keeps that on
    # this test's own stream instead of pytest's session-wide capture file.
    workspace = tmp_path / "workspace"
    path = tmp_path / "elsewhere/config.toml"
    path.parent.mkdir()
    path.write_text("", encoding="utf-8")
    runtime = SimpleNamespace(start=AsyncMock(), shutdown=AsyncMock(), core=object())
    builder = Mock(return_value=runtime)
    monkeypatch.setattr(app_main, "build_app_runtime", builder)
    monkeypatch.setattr(
        app_main,
        "DesktopBridgeServer",
        lambda *args, **kwargs: SimpleNamespace(
            serve_stdio=AsyncMock(), aclose=AsyncMock(), set_remote_access=Mock()
        ),
    )
    monkeypatch.setattr(
        app_main,
        "RemoteAccessController",
        lambda *args: SimpleNamespace(
            start=AsyncMock(), aclose=AsyncMock(), handle=AsyncMock()
        ),
    )
    await app_main.serve_bridge(str(path), workspace)
    assert builder.call_args.kwargs["workspace"] == workspace
    runtime.shutdown.assert_awaited_once()


def test_dev_launch_makes_top_level_plugins_importable(tmp_path: Path):
    """开发态启动形态下，入口必须让 `plugins.<id>` 可导入。

    桌面 dev 用 `python main.py` 以 apps/backend 为脚本目录启动后端，仓库根不在
    sys.path 上；而插件包内部与 bootstrap 的默认记忆引擎都用 plugins.<id>.<module>
    绝对导入。少了入口这一步，插件会在导入期全部失败并被内核静默跳过。

    pytest 自身的 `pythonpath = . apps/backend` 恰好会掩盖这个缺口，所以这里用
    子进程复刻真实的 sys.path 形态，而不是在当前进程里断言。
    """
    import subprocess
    import sys

    repository_root = Path(__file__).resolve().parents[2]
    backend_root = repository_root / "apps" / "backend"
    workspace = tmp_path / "workspace"
    config_path = tmp_path / "config.toml"

    probe = "\n".join(
        [
            "import sys",
            f"sys.path[:] = [p for p in sys.path if p != {str(repository_root)!r}]",
            "import main",
            f"code = main.main(['init', '--workspace', {str(workspace)!r},"
            f" '--config', {str(config_path)!r}])",
            "import plugins.default_memory.backend.config",
            "print('PLUGINS_IMPORTABLE', code)",
        ]
    )
    result = subprocess.run(
        [sys.executable, "-c", probe],
        cwd=backend_root,
        capture_output=True,
        # 入口把 stdout/stderr 统一成 UTF-8，而 text=True 按宿主 locale 解码
        # （中文 Windows 上是 cp936），读取线程会以 UnicodeDecodeError 死掉，
        # 测试于是只在 UTF-8 locale 的 CI 上通过。显式固定编码。
        encoding="utf-8",
        errors="replace",
    )

    assert result.returncode == 0, result.stderr
    assert "PLUGINS_IMPORTABLE 0" in result.stdout


async def test_bridge_migrates_before_uninstall_and_mcp_enablement(
    tmp_path, monkeypatch
):
    """Cold-start ordering cannot revive cleared data or hide existing servers."""
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    old = workspace / "mcp_servers.json"
    old.write_text('{"servers":{"docs":{"command":["docs-server"]}}}', encoding="utf-8")
    (workspace / "schedules.json").write_text("[]", encoding="utf-8")
    config = tmp_path / "config.toml"
    config.write_text("", encoding="utf-8")

    def uninstall(workspace, config_path):
        assert not old.exists()
        # An explicitly requested data deletion must run after the upgrade.
        (workspace / "plugin-data/schedule/schedules.json").unlink()

    def build(cfg, **kwargs):
        import tomllib

        assert tomllib.loads(config.read_text())["plugins"]["mcp"]["enabled"] is True
        assert not (workspace / "plugin-data/schedule/schedules.json").exists()
        raise RuntimeError("checked before runtime starts")

    monkeypatch.setattr(
        "desktop_bridge.runtime.plugin_package_transaction.apply_pending_plugin_operations",
        uninstall,
    )
    monkeypatch.setattr(app_main, "build_app_runtime", build)
    with pytest.raises(RuntimeError, match="checked before runtime starts"):
        await app_main.serve_bridge(str(config), workspace)


@pytest.mark.asyncio
async def test_module_entrypoint_exit_codes(monkeypatch: pytest.MonkeyPatch):
    """以 `python -m main` 方式运行时的三条退出路径。"""
    import runpy
    import sys

    monkeypatch.setattr("pathlib.Path.exists", lambda self: False)
    monkeypatch.setattr(sys, "argv", ["main.py", "--config", "missing.json"])
    with pytest.raises(SystemExit) as exc:
        runpy.run_module("main", run_name="__main__")
    assert exc.value.code == 1

    def _fake_asyncio_run(coro):
        coro.close()
        return None

    monkeypatch.setattr("pathlib.Path.exists", lambda self: True)
    monkeypatch.setattr("asyncio.run", _fake_asyncio_run)
    monkeypatch.setattr(
        "agent.config.Config.load",
        classmethod(lambda cls, path="config.toml", **kwargs: SimpleNamespace()),
    )
    monkeypatch.setattr(
        "bootstrap.app.build_app_runtime",
        lambda *args, **kwargs: SimpleNamespace(run=AsyncMock()),
    )
    monkeypatch.setattr(sys, "argv", ["main.py", "cli"])
    with pytest.raises(SystemExit) as exc:
        runpy.run_module("main", run_name="__main__")
    assert exc.value.code == 2

    monkeypatch.setattr(sys, "argv", ["main.py"])
    with pytest.raises(SystemExit) as exc:
        runpy.run_module("main", run_name="__main__")
    assert exc.value.code == 0
