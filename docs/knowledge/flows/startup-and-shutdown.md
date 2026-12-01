---
title: 启动与关闭流程
kind: 流程说明
status: 当前有效
last_verified_commit: 0f870fd0
source_paths:
  - apps/backend/main.py
  - apps/backend/bootstrap/app.py
  - apps/backend/bootstrap/tools.py
  - apps/backend/bootstrap/runtime/
  - apps/backend/bootstrap/channels.py
  - apps/backend/bootstrap/channel_host.py
  - apps/backend/core/roles/role_runtime.py
  - apps/desktop/src/bridge/bridgeClient.ts
related:
  - ../architecture/current-backend.md
---

# 启动与关闭流程

## 当前启动

```mermaid
sequenceDiagram
  participant Main as main.py
  participant App as AppRuntime
  participant Core as build_core_runtime
  participant Plugin as PluginKernel
  participant Bridge as DesktopBridgeServer
  Main->>Main: ConfigTransaction.recover() / 固定插件文件迁移
  Main->>Main: apply_pending_plugin_operations() / MCP 自动启用 / Config.load()
  Main->>App: Config + workspace
  App->>App: 首次 start 幂等检查固定插件文件迁移
  App->>Core: prepare_core_runtime(build_core_runtime)
  Core->>Core: providers / sessions / roles / tools / memory
  App->>Core: CoreRuntime.start()
  Core->>Plugin: load_all()
  Plugin-->>Core: event handlers / channels
  Core->>Core: AgentLoop / spawn 绑定内核（回合与工具事件每次使用时读取）
  App->>App: GenerationManager.start(第 1 代)
  App->>App: start_channels() -> ChannelHost.start_all()
  App->>App: RuntimeDispatcher / outbound / RuntimeBackground 发布 scene；定时、主动与整理循环由插件拥有
  Main->>Bridge: create server
  Bridge-->>Main: 私有 stdout 发布 loopback 地址/凭据
  Main->>Bridge: WebSocket 首帧认证，再请求 health
```

`serve_bridge()` 在恢复配置和构建 runtime 前取得工作区进程锁，阻止第二个后端同时打开同一可写工作区；进程关闭或被终止后由操作系统释放锁。运行期间把普通 stdout 重定向到 stderr。共享 bridge 创建后装配进程级 `RemoteAccessController`，恢复设备授权和显式开启的手机入口；状态损坏或手机端口占用只令远程接入失败，不关闭本机服务。控制器不随 runtime generation 换代。Windows 默认使用 `--transport websocket`：私有 stdout 只发布一次 loopback 地址和进程凭据，Electron 通过首帧认证后检查 `health`。未指定此参数的 CLI 保留 UTF-8 JSONL stdio 兼容入口，复用同一个共享服务和调度器。

WebSocket 连接退出只移除该连接；已接纳请求和聊天归进程所有。Electron 的 socket 可重新连接到原进程，不自动重放请求；显式 `restart()` 才重启子进程。stdin EOF 是拥有后端的桌面进程发出的停止信号：结束本机传输后，先撤回手机授权并关闭 HTTP/WS 监听，再关闭 bridge 调度器/服务，最后执行下面的 runtime 关闭流程。手机入口或 bridge 清理失败也会执行后续清理和 runtime shutdown；工作区锁最后释放。

scene、schedule、mcp 和 proactive 的五个固定旧文件在插件加载前迁入 `plugin-data/`，已有新目标优先，旧来源核对后归档；失败阻止启动。迁移先于待执行安装/卸载，使用户要求的插件数据删除也覆盖迁入文件。`init_workspace` 在配置加载和预建空文件前执行同一迁移；直接调用 `AppRuntime.start()` 也会处理。代际准备和热重载不迁移文件。路径与恢复边界见[存储决策](../../decisions/2026-11-04-plugin-storage-paths.md)。

设置保存不重启进程：`AppRuntime.prepare()` 构建新一代 `CoreRuntime`，`publish()` 切换后旧代排空后关闭（见 [当前后端架构](../architecture/current-backend.md#运行时换代)）。

## 当前关闭

```mermaid
sequenceDiagram
  participant App as AppRuntime
  participant Loop as Bus / AgentLoop
  participant Gen as 各代 CoreRuntime
  participant Plugin as PluginKernel
  participant Store as Channels / Memory / HTTP
  App->>Loop: close inbound, stop control tasks
  App->>App: stop (cancel in-flight work) and drain RuntimeBackground
  App->>Gen: drain accepted work
  App->>Loop: drain outbound
  App->>Store: ChannelHost.stop_all()
  App->>Gen: stop(force)
  Gen->>Plugin: terminate_all()
  Gen->>Gen: EventBus close / provider close
  Gen->>Store: MemoryRuntime.aclose()
  App->>Loop: stop outbound dispatch, close EventBus
  App->>Store: SharedHttpResources.aclose()
```

各步骤经 `run_cleanup_steps(..., aggregate_errors=True)` 执行，单步失败不阻止后续清理，错误最终聚合抛出。

`RoleRuntimeRegistry.close()` 关闭单个 RoleRuntime 时先 `begin_closing()` 拒绝新工作，再取消已登记的 active work；active work 仍未归零时直接抛错，不能静默结束。
