---
title: Shiori 能力地图
kind: 能力地图
status: 当前有效
last_verified_commit: 11be84ab
source_paths:
  - apps/backend/bootstrap/
  - apps/backend/core/
  - apps/backend/agent/
  - plugins/proactive/
  - apps/backend/conversation/
  - apps/backend/session/
  - apps/backend/desktop_bridge/
  - apps/backend/client_api/
  - apps/client/src/
  - apps/desktop/
  - plugins/
  - packages/sdk/
  - apps/site/
related:
  - index.md
  - architecture/overview.md
---

# Shiori 能力地图

客户端相关条目按阶段 A 合并基线 `11be84ab` 核验。范围与后续阶段见[收尾决定](../decisions/2026-12-04-stage-a-completion.md)，真人操作状态见[验收矩阵](../_handbook/stage-a-acceptance.md)。

| 领域 | Owning module | 主要下游 |
| --- | --- | --- |
| 应用启动与装配 | `apps/backend/main.py`、`apps/backend/bootstrap/app.py`（`AppRuntime`）、`apps/backend/bootstrap/tools.py`（`build_core_runtime` / `CoreRuntime`）、`apps/backend/bootstrap/wiring.py`（memory toolset/context/toolset 工厂与回合进度接线） | 渠道、Agent、角色运行时、主动循环、桌面桥接 |
| 运行时换代与热重载 | `apps/backend/bootstrap/runtime/`（`GenerationManager`、`RuntimeLease`、`RuntimeDispatcher`、`RuntimeBackground`、prepare/publish、关闭顺序） | 设置保存后的配置发布、渠道交接、后台任务交接 |
| 角色聚合 | `apps/backend/core/roles/store.py`、`apps/backend/core/roles/services.py`、`apps/backend/core/roles/role_runtime.py` | 会话绑定、关系、记忆、主动行为、桌面 UI |
| 关系与场景 | `plugins/affection/`（关系、好感、寂寞、场景追问状态）、`plugins/scene/`（场景观察）、`apps/backend/core/roles/affection_host.py`、`apps/backend/core/scene/host.py` | 心情/寂寞、主动触发、场景追问、自动 CG |
| 会话 | `apps/backend/session/` | Agent 回合、在线状态、消息历史、搜索 |
| 对话持久化与群聊旁听 | `apps/backend/conversation/`（含 `listening*.py`） | 线程投影、旧数据迁移、跨入口消息连续性、群聊旁听窗口 |
| 上下文压缩 | `apps/backend/core/compaction*.py`（`CompactionController`）、`apps/backend/agent/core/passive_turn/compaction*.py`、`apps/backend/agent/prompting/input_budget.py` | 按 `model_context_window` 计算输入预算、自动/手动 `/compact`、上下文窗口展示 |
| 记忆契约 | `packages/sdk/python/shiori_sdk/memory/`（`MemoryEngine`、`MemoryQuery`、`MemoryMutation`）、`apps/backend/core/memory/`（`MemoryRuntime`、Markdown 记忆、群环境、角色记忆路径） | Agent 检索与生命周期插件 |
| 记忆整理 | `plugins/memory_optimizer/`（系统插件：整理循环、`MEMORY_OPTIMIZER`）、`apps/backend/core/memory/markdown/host.py`（`MARKDOWN_MEMORY`） | Markdown 记忆、角色模型、任务面板 |
| 默认记忆引擎 | `plugins/default_memory/backend/`（`engine/` 查询与写入策略，`semantic/` 向量存储、召回、响应后写入；原 `memory2` 已并入此处） | 查询与提取策略、向量存储、召回与上下文注入、响应后写入 |
| 主动行为 | `plugins/proactive/`、`apps/backend/agent/proactive_host/`（`PROACTIVE_HOST`）、`apps/backend/agent/initiated_delivery.py`（`CONVERSATION`） | 传感、裁定、Agent tick、投递、状态持久化。循环在系统插件里，进程内一份，发布后按角色加减；tick 经 `PROACTIVE_HOST`。心情戳记读本代 `CONVERSATION.reply_state`，主动开关与配置读 `ROLES.plugin_settings` |
| Drift | `plugins/proactive/backend/drift.py`、`drift_state.py`、`drift_tools.py` | 特殊回合、工具、主动状态 |
| NovelAI | `plugins/novelai/backend/`（`service.py`、`client.py`、`store.py`、`tool.py`、`rpc.py`）、`plugins/novelai/ui/` | 手动图片生成、自动 CG、桌面图片面板 |
| 自动 CG | `plugins/novelai/backend/auto_cg.py`、`plugins/novelai/backend/auto_cg_controller.py`，场景判断在 `plugins/scene/` | 场景判断、生成、消息推送、权威角色会话 |
| 渠道 | `apps/backend/infra/channels/`、`apps/backend/bootstrap/channels.py`、`apps/backend/bootstrap/channel_host.py`（`ChannelHost`）、`apps/backend/core/channels/hub.py`、`apps/backend/core/common/channel_directory.py`；合约在 `shiori_sdk.channels`；外部渠道全部是插件：`plugins/telegram/`、`plugins/qq/`、`plugins/qqbot/`、`plugins/feishu/`、`plugins/grok_bot/`（Grok Bot 双向私聊） | 消息总线、会话定位、媒体发送、角色绑定 |
| 账号与身份 | `apps/backend/core/accounts/`、`apps/backend/agent/account_delivery/`、`apps/backend/core/identity/` | 渠道账号投递、用户身份配对 |
| Agent 回合 | `apps/backend/agent/core/`、`apps/backend/agent/looping/`、`apps/backend/agent/turns/`、`apps/backend/agent/lifecycle/` | 上下文、推理、工具、输出、生命周期事件 |
| 工具、MCP | `apps/backend/agent/tools/`、`packages/mcp-client/src/shiori_mcp_client/`（stdio/HTTP 客户端）、`plugins/mcp/`（配置、授权与工具管理，默认关）、`apps/backend/bootstrap/toolsets/` | ToolRegistry、ToolExecutor、远端工具连接 |
| 插件宿主与 SDK | `apps/backend/agent/plugin_host/`（`PluginKernel`）、`packages/sdk/`（`shiori_sdk`，版本源 `packages/sdk/python/shiori_sdk/_version.py`）、`packages/shiori-host-testing/` | 插件发现/加载/卸载、回合与工具事件、渠道、RPC、服务注册 |
| 插件包与配置管理 | `apps/backend/desktop_bridge/runtime/plugin_*.py`、`apps/backend/client_api/contracts/management.py`、`apps/client/src/plugins/`、`scripts/build-plugin.mjs`、`scripts/plugin-distribution.mjs` | 两端管理外壳、精确候选/信任/配置目标、安装卸载事务；Windows 私有插件代码加载仍在桌面宿主 |
| 调度与角色任务 | `plugins/schedule/`（系统插件：调度器、工具、`SCHEDULER`、任务面板区块）、`apps/backend/agent/schedule_host.py`（`SCHEDULE_HOST`）、`apps/backend/desktop_bridge/runtime/role_tasks.py`（保留代的查询/取消）、`role_task_service.py`（单代后台任务和 `MEMORY_OPTIMIZER` 读模型）、`apps/client/src/tasks/` | 两端宿主任务列表与精确取消；Windows 调度编辑区块仍由真实插件贡献 |
| 共同业务契约与接入 | `apps/backend/client_api/contracts/`、`admission.py`、`caller.py`、`server.py`、`remote_server.py`、`gateway.py`、`apps/backend/desktop_bridge/`、`scripts/gen_client_requests.py` | 本机/配对认证、单一领域服务和调度器、生成请求/结果/事件；媒体交付位置适配保留 |
| 共享宿主功能 | `apps/client/src/`（`api/`、`session/`、`roles/`、`settings/`、`accounts/`、`identities/`、`phone/` 等）、`apps/client/src/web/` | Windows/Web 共用业务状态与功能视图，根 owner 保留草稿和已接纳操作；Android 壳在 B 接入 |
| 当前设备文件与资源 | `apps/backend/client_api/files.py`、`resources.py`、`file_policy.py`、`apps/client/src/platform/ClientHost.tsx`、`apps/desktop/src/bridge/clientFiles.ts`、`clientResourceBorrows.ts` | 不透明资源与受管附件、本机/上传输入、当前设备保存；main-only 临时借用不开放为远程 IPC |
| Windows 壳与插件宿主 | `apps/desktop/src/`、`apps/desktop/renderer/src/` | 原生窗口/托盘/通知、共享 owner 装配、插件 UI/background/surface 和自定义设置 |
| 实例、接入与诊断 | `apps/backend/client_api/access.py`、`native_channel.py`、`diagnostics.py`、`apps/desktop/src/bridge/nativeHostSupervisor.ts`、`apps/client/src/access/`、`instance/`、`about/` | 配对设备管理、实际宿主更新/重启确认、固定私有 native 协议与诊断导出 |
| 官网 | `apps/site/`（Astro 静态站，`https://www.windchant.online`；设计 token、Tailwind 主题、场景背景直接引用 `apps/desktop/renderer/`） | Vercel 部署（仓库根 `vercel.json`：Root Directory 是仓库根，`outputDirectory` 为 `apps/site/dist`；`/_astro/` 一年 immutable，HTML `max-age=0`，无哈希图标一天；忽略构建脚本 `apps/site/scripts/vercel-ignore-build.sh`）、GitHub Pages 工作流（`.github/workflows/site-pages.yml`）；更新日志 `/changelog/` 构建期经 GitHub API 读取 Release（`GITHUB_TOKEN`），Release 发布后由 `.github/workflows/site-redeploy-on-release.yml` 调 Vercel Deploy Hook 重部署 |
| 单角色剧情 | `plugins/story/backend/`、`plugins/story/ui/`（依赖 NovelAI 插件） | 剧情事实、角色/玩家快照、提交事件、固定故事日期与“清晨/上午/下午/夜晚/深夜”五段时段时钟、桌面剧情界面 |
| 桌宠语音 | `plugins/desktop_pet/background/voice/`、`plugins/desktop_pet/backend/voice_rpc.py`、`plugins/desktop_pet/backend/voice_preferences.py`、`apps/desktop/src/native/`、`apps/desktop/renderer/src/voice/`；ASR/TTS provider 为 `plugins/sensevoice_asr/`、`plugins/gpt_sovits_tts/` | 录音、ASR、角色 Loop、按句 TTS、播放与中断 |
| 其他内置插件 | `plugins/<id>/`（`browser_use`、`computer_use`、`context_pressure`、`herdr`、`meme`、`observe`、`plugin_undo`、`screen_perception`、`shell_restore`、`shell_safety`、`status_commands`、`tool_loop_guard`）。Herdr 与屏幕识别的宿主衔接见 [Agent 生命周期与工具](modules/agent-lifecycle-and-tools.md) | 各插件自己的 `backend/`、`ui/`、`surface/`、`background/` |

```mermaid
flowchart LR
    Channel["渠道 / 桌面端"] --> Bus["消息总线"]
    Bus --> Session["Session / Conversation"]
    Session --> Agent["Agent 回合"]
    Role["角色运行时"] --> Agent
    Memory["记忆"] --> Agent
    Agent --> Tools["工具 / 插件 / MCP"]
    Agent --> Output["输出分发"]
    Proactive["Proactive / Drift"] --> Agent
    Relationship["关系 / 场景"] --> Proactive
    Relationship --> AutoCG["自动 CG"]
    AutoCG --> NovelAI["NovelAI"]
    NovelAI --> Output
    Output --> Channel
```
