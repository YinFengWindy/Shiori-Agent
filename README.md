<div align="center">
  <p><strong>中文</strong> | <a href="./README.en.md">English</a></p>
  <img src="./assets/shiori-app-icon.png" alt="Shiori 图标" width="96" />
  <h1>Shiori</h1>
  <p><strong>让角色走进日常</strong></p>
  <p>以角色为核心的Personal Agent。<br />记得聊过的往事，会主动找你聊天，也能帮你处理手头的事</p>
  <p>
    <a href="https://github.com/YinFengWindy/Shiori-Agent/releases/latest"><strong>下载 Windows 版</strong></a>
    ·
    <a href="https://github.com/YinFengWindy/Shiori-Agent/releases/tag/android-v0.1.3"><strong>下载 Android APK</strong></a>
    ·
    <a href="https://www.windchant.online/">官网</a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/platform-Windows%20x64%20%7C%20Android-2563eb?style=flat-square" alt="Windows x64 / Android" />
    <a href="https://github.com/YinFengWindy/Shiori-Agent/releases/latest"><img src="https://img.shields.io/github/v/release/YinFengWindy/Shiori-Agent?style=flat-square" alt="最新 Release" /></a>
    <a href="https://www.npmjs.com/package/@yinfengwindy/shiori-sdk"><img src="https://img.shields.io/npm/v/@yinfengwindy/shiori-sdk?style=flat-square&amp;label=npm%20SDK" alt="npm SDK 版本" /></a>
    <a href="https://pypi.org/project/shiori-sdk/"><img src="https://img.shields.io/pypi/v/shiori-sdk?style=flat-square&amp;label=PyPI%20SDK" alt="PyPI SDK 版本" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-16a34a?style=flat-square" alt="MIT license" /></a>
  </p>
</div>

## 简介

Shiori 以角色为中心组织人设、记忆、会话、素材与关系。你可以创建多个角色，赋予各自的性格和经历，陪它们聊天、安排任务，或走进一段独立的故事。

角色也可以通过 Telegram、QQ、飞书和 Grok Bot 与你相处。不同入口延续同一份角色身份与状态；群聊、未绑定身份的私聊会保留各自的上下文。

## 交流群

QQ 群：Shiori-Agent交流群，群号 `1129810364`。

<img src="./assets/readme/shiori-qq-group-qr.png" alt="Shiori-Agent交流群二维码，群号 1129810364" width="220" />

## 界面

<table>
  <tr>
    <th>和角色聊天</th>
    <th>编辑角色资料与设定</th>
  </tr>
  <tr>
    <td><img src="./assets/readme/chat.png" alt="聊天界面，右侧展示角色立绘、心情和当下想法" width="100%" /></td>
    <td><img src="./assets/readme/role-settings.png" alt="角色详情页的资料、记忆、能力与账号分区" width="100%" /></td>
  </tr>
</table>

<table>
  <tr>
    <th>故事入口</th>
    <th>故事化场景</th>
  </tr>
  <tr>
    <td><img src="./assets/readme/story-menu.png" alt="故事主菜单，可新建剧情、载入存档或查看 CG" width="100%" /></td>
    <td><img src="./assets/readme/story-scene.png" alt="故事场景，展示当前日期、场景、角色对白和行动输入框" width="100%" /></td>
  </tr>
</table>

## 快速开始

1. 在 [最新 Release](https://github.com/YinFengWindy/Shiori-Agent/releases/latest) 下载并安装 Windows x64 版。
2. 首次启动后，跟随「模型 → 角色 → 开始」引导：填写模型服务、API Key 与模型参数，创建第一个角色，再进入聊天。
3. 需要其他能力时，在「设置 → 插件」启用对应插件；外部聊天账号在角色详情的「账号」中添加。

**在 Android 上使用：** 安装 Android 8.0 或更高版本适用的 APK，然后在 Windows 的「设置 → 手机连接」开启手机接入。用手机扫描配对码，即可继续同一角色的对话。[手机连接指南](./docs/_handbook/mobile-access.md)

Windows 0.6.0 内置 SDK 4.2.1。升级后可以继续使用已有角色、会话和插件数据。外部插件需声明兼容 SDK 4.2。使用旧版通用配置页的插件需改为注册自己的设置组件。

启动时会自动检查更新，也可以在「设置 → 关于」手动检查。Windows 上使用 Agent 的 shell 工具需要安装 PowerShell 7，并确保 `pwsh` 在 PATH 中。

| 服务 | 用途 | 何时需要 |
| --- | --- | --- |
| 模型服务 | 角色回复、Agent 任务与故事推进 | 开始对话前配置 |
| Embedding 服务 | 语义记忆检索 | 使用语义记忆时配置 |
| Telegram / QQ（NapCat）/ QQBot / 飞书 / Grok Bot | 外部聊天渠道 | 启用相应渠道时配置 |
| NovelAI | 图片生成、故事背景与 CG | 使用生图时配置 |
| ASR / TTS 服务 | 语音交互 | 使用语音时配置 |

## 主要能力

| 能力 | 可以做什么 |
| --- | --- |
| 角色与对话 | 创建、导入和导出角色卡，编辑设定、性格与回复规则；管理头像、心情立绘和素材；保留聊天记录、搜索消息，可开启流式回复、自然分条回复，并在回复间插话。 |
| 记忆与好感度 | 检索和整理长期记忆，在角色页查看记忆与好感度时间线；好感度随互动变化，覆盖厌恶到挚爱的七个阶段；聊天侧栏展示心情、当下想法与关系标签。 |
| 主动互动与任务 | 角色根据关系和互动情况主动开口；启用空闲活动后可自行使用工具；支持任务与定时安排。 |
| 故事与场景 CG | 带着角色快照进入独立剧情，用行动推进故事；自动存档、回看记录，在 CG 鉴赏中查看生成的画面。角色自动 CG 支持中文、多行补充要求。 |
| 桌宠与语音 | 导入桌宠素材包，让角色停留在桌面并展示回复气泡；可配置语音交互。当前同时启用一个角色的桌宠。 |
| 直播陪伴 | 在桌宠能力卡片中配置哔哩哔哩直播间，扫码登录后让角色回应弹幕；支持暂停、继续与停止，需启用桌宠并配置语音合成。 |
| 多端与角色手机 | 为角色添加渠道账号；在聊天页打开角色的小手机，查看它的账号、联系人和渠道会话。 |
| 工具与插件 | 按需使用文件、shell、搜索等工具；启用 Browser Use / Computer Use 后可操作浏览器与桌面；屏幕读取插件也可单独做只读分析。 |
| 编程协作 | 通过 Herdr 向本机 Coding Agent 发送消息或中断，也可让角色查看和接手任务，并在结束后回报结果。 |

即时聊天、好感、场景观察、定时任务、主动推送、记忆整理、故事、桌宠、生图和外部渠道都通过插件提供，可按需启停；基础聊天保持可用。记忆配置在「默认记忆引擎」插件中管理。

「设置 → 插件」支持启停、配置和 ZIP 安装。多数插件调整可即时生效，需要重启时界面会明确提示。ZIP 安装、更新与卸载在重启后生效，第三方插件首次执行前需要确认信任。Browser Use 与 Computer Use 默认停用；Browser Use 可选择 agent-browser 或需自行安装的 ego(lite) 后端。插件开发入口见下方 SDK 文档。

[SenseVoiceSmall ASR](./plugins/sensevoice_asr/README.md) 与 [GPT-SoVITS TTS](./plugins/gpt_sovits_tts/README.md) 是随应用内置的本地语音 provider，默认停用，在「设置 → 插件」启用后可独立配置和测试，也可供桌宠选择；推理服务需另行准备或由插件托管。

### 数据与配置

- 默认工作区：`%USERPROFILE%\.shiori\workspace\`，保存角色、会话、记忆和素材。
- 主配置：工作区中的 `config.toml`，包含模型服务及部分插件配置；插件私有数据和独立配置通常位于 `plugin-data\<插件 id>\`。
- 模型请求会发送给你配置的模型服务；启用生图、外部渠道或语音后，相应内容也会发送给对应服务。
- 手动迁移或修改工作区前，请先退出 Shiori 并备份。

## 开发与 SDK

### 本地开发

环境：Windows x64、Node.js 22.15+、pnpm 10.33.0、Python 3.12+、uv、PowerShell 7。

```powershell
uv sync --dev --locked
pnpm install --frozen-lockfile
pnpm dev
```

开发环境使用 [Browser Use](./plugins/browser_use/README.md) 的 agent-browser 后端或 [Computer Use](./plugins/computer_use/README.md) 前，分别运行 `pnpm prepare:browser-use` / `pnpm prepare:computer-use` 准备原生组件。

开发模式的 Python bridge 使用项目 `.venv` 中的解释器。常用检查如下；日常修改按影响范围选择相关测试。

```powershell
pnpm lint
pnpm typecheck
pnpm run desktop:test --file RoleDetailPage.test.tsx
.venv\Scripts\black.exe --check .
.venv\Scripts\ruff.exe check .
.venv\Scripts\pytest.exe -q tests/backend/core/roles/
```

桌面单测可重复传入 `--file` 合并筛选，用 `--test-name-pattern` 按名称筛选，或用 `--list` 仅列出文件。`pnpm test` 运行桌面单测及官网构建验收；默认 `pytest` 运行宿主契约集，插件与 SDK 分别由独立验收入口执行，见[插件测试](./docs/agents/plugin-testing.md)。`pnpm build` 构建桌面端。

### 插件 SDK

**当前 SDK 版本为 4.2.1。** 前端包为 [@yinfengwindy/shiori-sdk](https://www.npmjs.com/package/@yinfengwindy/shiori-sdk)，后端包为 [shiori-sdk](https://pypi.org/project/shiori-sdk/)（Python 3.12+）。仓库内开发使用 workspace 包。外部插件可按下列范围安装。

```sh
pnpm add -D "@yinfengwindy/shiori-sdk@>=4.2.1 <4.3.0"
uv add "shiori-sdk>=4.2.1,<4.3.0"
```

插件位于 `plugins/<id>/`：`manifest.yaml` 写 `api: 4` 和 `sdk: ">=4.2.1 <4.3.0"`，`backend/` 放 Python 后端，`tests/` 放插件测试。前端由一个 `frontend.entry` 具名导出 `ui`、`background`、`surface`；SDK、React 和 React DOM 保留为 external，依赖范围写在 `package.json` 的 `peerDependencies`，构建时生成 `frontend.peers`。

在仓库根目录运行 `pnpm new-plugin example --ui` 可生成插件模板。后端 RPC 变更后运行 `pnpm rpc:generate`、`pnpm rpc:check`；`pnpm plugins:contract` 验证真实宿主下的插件生命周期。

**SDK 使用自定义 A.B.C 规则：A 表示整体代际，B 允许破坏性 API 变更，C 用于同一 A.B 内的兼容更新。** SDK 4.2 移除了 `settingsSection.kind: "schema"` 设置页注册；外部插件需要检查调用者、声明明确兼容范围并验证。同一 A.B 内不增加已有 Key/Protocol 的必需方法；兼容扩展仍遵守当前扩展面冻结，不设 Unreleased 批次。旧 capability、phase 等接口的迁移说明见 [SDK 兼容说明](./packages/sdk/README.md#compatibility)。

桌面版本、SDK 版本和插件自身版本各自独立。有包内容变化的已有插件在正式发版前只升一次 patch，新插件保留初始版本，未变插件不升号。插件 `version` 与 Python 包元数据保持一致。

- [SDK README](./packages/sdk/README.md)：安装、React peer 与独立测试配置。
- [插件教程](./docs/_handbook/plugins-tutorial.md)：从创建插件到开发界面。
- [插件指南](./docs/_handbook/plugin-guide.md)：包结构、`api: 4` 与 SDK 约束。方法签名见 [API 参考](./docs/_handbook/plugin-api.md)。
- [插件测试](./docs/agents/plugin-testing.md)：插件独立运行与宿主集成测试。

## License

[MIT](./LICENSE)
