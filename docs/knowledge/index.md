---
title: Shiori 项目知识库
kind: 知识库入口
status: 当前有效
last_verified_commit: 11be84ab
source_paths:
  - apps/backend/main.py
  - apps/backend/bootstrap/
  - apps/backend/core/
  - apps/backend/agent/
  - plugins/proactive/
  - apps/backend/desktop_bridge/
  - apps/backend/client_api/
  - apps/client/src/
  - apps/desktop/
  - plugins/
  - packages/sdk/
related:
  - map.md
  - architecture/overview.md
  - architecture/current-backend.md
  - impact/change-impact-index.md
---

# Shiori 项目知识库

这里记录 Shiori 当前已经实现的能力、模块所有权、关键数据流和修改影响。它面向维护者和 Agent，目标是先定位，再理解，再安全修改。

后端是 Python（`apps/backend/`），业务契约在 `client_api/contracts/`；Windows（`apps/desktop/`）与手机 Web 共同消费 `apps/client/src/` 的业务状态、控件和功能视图。Windows 保留 Electron 原生能力与插件宿主，手机连接同一后端实例；正式 Android 工程属于阶段 B，服务器/Linux/WSL 属于 C。插件位于仓库顶层 `plugins/<id>/`（`manifest.yaml` + `backend/`、`ui/`、`surface/`、`background/` 子目录），外部渠道全部以插件形式提供；插件 SDK 位于 `packages/sdk/`（Python 包 `shiori_sdk` 与 npm 包 `@yinfengwindy/shiori-sdk`）。

阶段 A 现行实现与边界见[收尾决定](../decisions/2026-12-04-stage-a-completion.md)；[验收矩阵](../_handbook/stage-a-acceptance.md)单列自动证据和待完成的真人操作，代码合并不代表整阶段真人验收通过。

## 导航

- [能力地图](map.md)：按业务能力找到 owning module。
- [总体架构](architecture/overview.md)：理解启动、消息、Agent 和持久化主链路。
- [当前后端架构](architecture/current-backend.md)：Python 后端的装配、运行时换代、RoleRuntime、插件内核与关闭顺序。
- [共享客户端、桌面端与桥接](modules/desktop-and-bridge.md)：正式业务 API、两端 owner、设备适配和私有 Windows 插件边界；实际远程接入步骤见[手机连接手册](../_handbook/mobile-access.md)。
- [被动回合流程](flows/passive-turn.md)、[启动与关闭流程](flows/startup-and-shutdown.md)：两条关键时序。
- [改动影响索引](impact/change-impact-index.md)：从准备修改的对象反查联动模块。
- 专题手册（长文，所有权仍以本目录的模块页为准）：[插件指南](../_handbook/plugin-guide.md)（含[生命周期与准入](../_handbook/plugin-lifecycle.md)、[前端契约](../_handbook/plugin-frontend.md)）、[插件 API 参考](../_handbook/plugin-api.md)、[插件教程](../_handbook/plugins-tutorial.md)、[渠道插件](../_handbook/channel-plugins.md)、[设计系统](../_handbook/design-system.md)、[主动推送](../_handbook/proactive-guide.md)、[Drift](../_handbook/drift-guide.md)、[Markdown 记忆](../_handbook/memory-markdown.md)、[模型输入预算](../_handbook/context-budget.md)、[打包插件验收](../_handbook/packaged-plugin-acceptance.md)。现行主动行为以 [主动行为与 Drift](modules/proactive-and-drift.md) 为准，不以两篇长文代替模块页。

## 完整验收问题矩阵

| 能力 | 知识页 | 至少应能回答的问题 |
| --- | --- | --- |
| 角色、关系、心情、素材 | [角色领域](modules/roles.md) | 角色由谁持久化；关系和寂寞如何推进；素材如何影响提示词和图片 |
| 会话与对话 | [会话与对话](modules/conversations-and-sessions.md) | Session 与 Conversation 的边界；消息如何投影和同步 |
| 记忆 | [记忆系统](modules/memory.md) | 检索、注入、写入和整理在哪里；宿主 Markdown 记忆与 `default_memory` 插件引擎如何分工 |
| 主动行为 | [主动行为与 Drift](modules/proactive-and-drift.md) | tick 如何触发；presence、裁定和投递如何连接 |
| Drift | [主动行为与 Drift](modules/proactive-and-drift.md) | Drift 状态如何持久化；与普通被动回合有何区别 |
| NovelAI 与自动 CG | [NovelAI 与自动 CG](modules/novelai-and-auto-cg.md) | 自动 CG 何时触发；冷却、去重、重试、消息回写如何工作 |
| 渠道 | [渠道系统](modules/channels.md) | Telegram、QQ、QQ Bot、飞书、Grok Bot 等渠道插件和统一 Channel 合约如何连接消息总线 |
| Agent、工具、插件、MCP | [Agent 生命周期与工具](modules/agent-lifecycle-and-tools.md) | 一个回合经历哪些 phase；工具怎样注册、搜索、执行和拦截 |
| 共享客户端与桥接 | [桌面端与桥接](modules/desktop-and-bridge.md) | Windows/Web 如何消费同一业务契约和状态；认证、当前设备能力与私有插件边界由谁维护 |
| Story 模拟 | [桌面端与桥接](modules/desktop-and-bridge.md) | Story 数据库、桥接命令和桌面剧情界面如何连接 |
| 桌宠语音 | [语音 Provider 与桌宠交互](modules/voice.md) | ASR 如何进入现有 Loop；TTS turn、中断、声音资产和指标由谁管理 |
| 调度与角色任务 | [调度与任务](modules/scheduling.md) | 定时任务如何创建、触发和展示；角色任务如何执行 |
| 本地数据与迁移 | [本地工作区数据](data/local-workspace.md) | 哪些数据是权威数据；删除、迁移和备份要注意什么 |

## 使用原则

知识页是源码核验后的摘要，不是冻结的规范。遇到细节问题，先用仓库搜索缩小范围，再读取 `source_paths` 中的源码。若文档与源码冲突，以源码和实际测试为准，并立即修正文档。

## 不要当成现行实现

- [LiteLLM 选型笔记](litellm-context-compaction-capabilities.md) 写于引入上下文压缩之前。#64 已落地，且没有 LiteLLM 依赖。预算与压缩以源码和 [模型输入预算](../_handbook/context-budget.md) 为准。
- `docs/research/` 是供应商和角色创作的调研笔记，不是模块说明。
