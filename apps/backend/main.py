"""
入口

正式模式（从仓库根目录执行）：
  uv run python apps/backend/main.py          启动桌面 bridge 主链
  uv run python apps/backend/main.py bridge   启动桌面 bridge 主链
"""

from __future__ import annotations

import argparse
import asyncio
import logging
import sys
from contextlib import redirect_stdout
from pathlib import Path

from agent.config import Config
from bootstrap.app import (
    DESKTOP_RUNTIME_FEATURES,
    build_app_runtime,
    configure_logging_stream,
)
from bootstrap.init_workspace import InitSummary, init_workspace
from bootstrap.paths import ensure_repository_root_importable
from bootstrap.workspace_lock import WorkspaceRuntimeLock
from client_api.access import RemoteAccessController
from core.common.workspace import resolve_default_workspace
from desktop_bridge import DesktopBridgeServer

logger = logging.getLogger(__name__)


def _build_argument_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="启动 Shiori runtime")
    parser.add_argument(
        "command",
        nargs="?",
        choices=("bridge", "desktop", "init"),
        help="运行命令；desktop 是 bridge 的兼容别名",
    )
    parser.add_argument("--config", default="config.toml", help="配置文件路径")
    parser.add_argument("--workspace", type=Path, help="工作区路径")
    parser.add_argument("--force", action="store_true", help="初始化时覆盖现有文件")
    parser.add_argument(
        "--transport",
        choices=("stdio", "websocket"),
        default="stdio",
        help="桌面业务传输；websocket 仅监听本机，stdio 保留兼容入口",
    )
    return parser


def _log_init_summary(summary: InitSummary) -> None:
    def _log_group(title: str, paths: list[Path]) -> None:
        if not paths:
            return
        logger.info("%s", title)
        for path in paths:
            logger.info("  %s", path)

    _log_group("已创建：", summary.created)
    _log_group("已覆盖：", summary.overwritten)
    _log_group("已跳过：", summary.skipped)
    if summary.notes:
        logger.info("说明：")
        for note in summary.notes:
            logger.info("  %s", note)
    if summary.next_steps:
        logger.info("下一步：")
        for step in summary.next_steps:
            logger.info("  %s", step)


async def serve_bridge(
    config_path: str = "config.toml",
    workspace: Path | None = None,
    *,
    transport: str = "stdio",
) -> None:
    """Run the bridge with stdout reserved for JSON throughout the runtime lifecycle."""
    protocol_output = sys.stdout
    # Startup diagnostics precede serve_stdio's stream setup; encode them as UTF-8
    # too. In-memory capture streams already store Unicode and need no reconfigure.
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8", errors="strict")
    # Process-wide redirection also covers ordinary print calls in channel threads.
    # Keep it active through shutdown and restore stdout even when startup fails.
    with (
        redirect_stdout(sys.stderr),
        WorkspaceRuntimeLock(workspace or resolve_default_workspace()),
    ):
        configure_logging_stream(sys.stderr)
        from desktop_bridge.config_transaction import ConfigTransaction

        ConfigTransaction(
            Path(config_path), workspace or resolve_default_workspace()
        ).recover()
        from desktop_bridge.runtime.plugin_package_transaction import (
            apply_pending_plugin_operations,
        )

        from bootstrap.plugin_data_paths import migrate_plugin_data_paths

        migrate_plugin_data_paths(workspace or resolve_default_workspace())
        apply_pending_plugin_operations(
            workspace or resolve_default_workspace(), Path(config_path)
        )
        from bootstrap.mcp_config_migration import migrate_mcp_enabled

        # Needs the workspace's server list, so it runs here, not in load_config.
        migrate_mcp_enabled(Path(config_path), workspace or resolve_default_workspace())
        runtime = build_app_runtime(
            Config.load(config_path),
            workspace=workspace or resolve_default_workspace(),
            features=DESKTOP_RUNTIME_FEATURES,
        )
        server: DesktopBridgeServer | None = None
        remote_access: RemoteAccessController | None = None
        try:
            await runtime.start()
            core_runtime = runtime.core
            if core_runtime is None:
                raise RuntimeError("desktop bridge runtime 未正确初始化 core")
            server = DesktopBridgeServer(
                core_runtime, app=runtime, config_path=Path(config_path)
            )
            remote_access = RemoteAccessController(
                server,
                workspace or resolve_default_workspace(),
            )
            server.set_remote_access(remote_access)
            await remote_access.start()
            if transport == "websocket":
                from client_api.server import serve_local_clients

                await serve_local_clients(server, protocol_output)
            else:
                await server.serve_stdio(output=protocol_output)
        finally:
            try:
                try:
                    if remote_access is not None:
                        await remote_access.aclose()
                finally:
                    if server is not None:
                        await server.aclose()
            finally:
                await runtime.shutdown()


def main(argv: list[str] | None = None) -> int:
    """解析命令行参数并执行对应的 runtime 入口。"""
    # 插件包在仓库顶层 plugins/，而本进程的 sys.path[0] 只是脚本目录
    # apps/backend；插件与默认记忆引擎都用 plugins.<id>.<module> 绝对导入，
    # 因此入口必须先把仓库根挂上，否则开发态下插件会在导入期全部失败。
    ensure_repository_root_importable()
    configure_logging_stream(sys.stderr)
    args = _build_argument_parser().parse_args(argv)
    config_path = str(args.config)
    workspace = args.workspace

    if args.command == "init":
        summary = init_workspace(
            config_path=config_path,
            workspace=workspace or resolve_default_workspace(),
            force=args.force,
        )
        _log_init_summary(summary)
        return 0

    if not Path(config_path).exists():
        logger.error(
            f"找不到配置文件 {config_path!r}，请先复制 config.example.toml 为 config.toml。"
        )
        return 1

    if args.transport == "websocket":
        asyncio.run(serve_bridge(config_path, workspace, transport="websocket"))
    else:
        asyncio.run(serve_bridge(config_path, workspace))
    return 0


if __name__ == "__main__":
    sys.exit(main())
