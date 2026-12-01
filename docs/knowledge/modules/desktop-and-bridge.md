---
title: 桌面端与桥接
kind: 领域说明
status: 当前有效
last_verified_commit: a0dc6d73
source_paths:
  - apps/desktop/src/
  - apps/desktop/scripts/
  - .github/workflows/windows-release.yml
  - apps/desktop/renderer/src/
  - apps/backend/desktop_bridge/
  - apps/backend/client_api/
  - plugins/story/
  - plugins/desktop_pet/
  - plugins/screen_perception/
related:
  - roles.md
  - conversations-and-sessions.md
  - scheduling.md
  - agent-lifecycle-and-tools.md
  - voice.md
---

# 桌面端与桥接

## 三层结构

- `apps/desktop/src/`：Electron 主进程、窗口、本地资源传输（`assets/`）和 Python bridge client（`bridge/`）。插件代码不进入主进程：主进程只提供通用原语——插件 surface 窗口（`surface/`：创建、拖拽跟随、松手惯性、缓动移动、retained state、原生右键菜单）、托盘条目（`tray/`）、原生录音/播放/全局按键（`native/`、`voice/`）、原生文件选择（按暂存复制或按原路径、选择目录）、承载插件常驻 `app.background` 代码的隐藏插件宿主窗口（`pluginHost/window.ts`）和隐藏音频采集窗口（`voice/window.ts`）。插件交付渲染进程代码与 Python 后端，经这些原语驱动窗口。
- `apps/desktop/renderer/src/`：React 界面，包含应用状态装配（`app/`）、聊天、角色、设置、记忆、手机（`phone/`，渠道会话浏览）、账号与身份、引导、插件管理与插件宿主服务（`plugins/`），以及插件后台宿主（`background/`）、surface 入口（`surface/`）和隐藏音频 renderer（`voice/`）。
- `apps/backend/desktop_bridge/`：Python 业务边界。`request_dispatcher.py` 负责并发与写入顺序，`request_router.py` 只分发 RPC；plugin、account、identity、phone（含手机记忆与旁听）、role、session/task、chat 请求依次交给对应 request handler，再调用 owning service 与 presenter（没有独立的 image handler）。`DesktopBridgeService` 仅装配依赖、管理生命周期、广播事件并统一映射响应与错误；`runtime/service.py` 的 `ReloadableDesktopService` 是稳定端点，负责 `runtime.apply` / `runtime.status`、插件配置/列表/信任/安装卸载、渠道列表、角色任务列表和主动目标预览，并把其余请求路由到持有 lease 的 runtime generation。

`apps/backend/client_api/server.py` 提供本机可信 WebSocket 传输，所有连接复用进程拥有的 `DesktopBridgeServer`、业务服务和请求调度器。它只监听 `127.0.0.1` 的随机端口，拒绝网页 Origin，首帧验证私有启动管道交付的进程凭据。

手机入口由同包的 `access.py`、`remote_server.py` 和 `gateway.py` 管理，默认关闭，独立监听配置的稳定回环端口供正式 Cloudflare Tunnel 转发。它使用设备配对 Cookie、精确的代理/Origin 校验，以及明确的请求/输出/事件投影；不直接暴露完整 desktop bridge。`DesktopBridgeServer.invoke` 复用已有 dispatcher，在真正执行前重新检查设备授权。手机聊天仍经过原有角色主会话和 Agent 工具权限；`media.py` 只授予明确引用的受支持媒体，禁止任意路径读取。普通聊天监听与 Windows 插件事件接收分开登记，公网监听者不会被误认为插件 renderer。

Windows 的“设置 → 手机连接”通过本机专属 `remote.*` 控制开启、地址、端口、连接探测、二维码及撤销。设备凭据摘要位于工作区 `remote-access.json`，不进入 renderer 设置或模型配置。配对页是最小接入页；完整共享聊天与上传由 A3 提供。正式域名、Tunnel 与手机移动网络验收仍须单独记录，参见 [接入手册](../../_handbook/mobile-access.md)。

`DesktopAppFrame.tsx` 只应装配状态、依赖与视图。bridge lifecycle、会话切换、角色管理、聊天交互、图片状态、UI effect 和导航历史已经按 hook 边界分离，新增行为应进入对应 hook/service，而不是重新堆回入口组件。

聊天草稿由 `chat/chatDraftStore.ts` 在 renderer 内存中按 `role:<id>` 保存文字、待发送附件和引用回复；会话加载、切换角色和离开聊天页不清空草稿，重启不保留。发送乐观清空提交快照，失败仅在草稿未被用户重新编辑时恢复，并合并保留等待发送期间异步导入的附件。附件选择和拖入异步完成后仍更新发起操作的角色草稿。输入框拖入本地图片通过 host-only `DesktopApi.importChatImages(File[])`，preload 使用 Electron `webUtils.getPathForFile`，主进程限制图片格式并复用本地资产大小校验、暂存与预览授权；不会下载网页图片或自动发送。

Windows packaged desktop uses an Electron-builder NSIS bundle with a PyInstaller onedir runtime under `resources/runtime`. The main process resolves packaged resources from `process.resourcesPath`, keeps the workspace and `config.toml` under `%USERPROFILE%\.shiori\workspace`, and starts the sidecar with explicit `bridge --transport websocket`, `--workspace`, and `--config` arguments. Release tags provide the application version and CI emits `SHA256SUMS.txt` alongside the installer; clean Windows installation, upgrade, uninstall, and feature smoke remain release-owner acceptance work.

Windows 自动发版的每日检查已暂停（插件系统重构 P1–P8 / D26）。恢复后仍以 `v0.5.0` 起最近正式版本累计至少 5 个 commit 为门槛；版本按十进位递增，所有校验与上传成功后才公开。固定 SHA、失败草稿恢复和手动发版入口见 [Windows 发版](../../agents/windows-releases.md)。

`SHIORI_DESKTOP_WORKSPACE` 可显式覆盖工作区与配置根；`SHIORI_DESKTOP_USER_DATA_DIR` 在单实例锁前选择设备 profile。真实打包版外部插件验收流程与自动化/桌面观察边界见 [打包版插件验收](../../_handbook/packaged-plugin-acceptance.md)。外部 renderer 的 React peers 在各自 UI、background、surface 文档内初始化，不能依赖主窗口曾先加载插件。

应用更新由 Electron 主进程的 `DesktopUpdateController` 管理，启动检查与设置中的手动检查共用同一生命周期。安装版自动下载新版本，下载完成后保留系统通知，并可从“设置 → 关于”重启安装；开发模式只显示版本并禁用更新操作。`pnpm dev` 每次启动读取当前提交可追溯的最近一个本地 `v*` 版本 tag，通过 `SHIORI_DEV_VERSION` 传给主进程；没有版本 tag 时使用 `package.json` 版本，不会改写文件。远端新 tag 需先 fetch 到本地并重启 dev。安装包始终使用打包元数据版本。`DesktopApi.updates` 通过独立 IPC 传递带 revision 的状态快照和事件，避免初始读取覆盖更晚的下载事件。关于页不加载后端配置，即使 Python bridge 离线也能显示更新状态。

桌宠语音的 Electron 主进程控制、隐藏 renderer 采集/播放与 Python provider 协调边界见 [桌宠语音交互](voice.md)。语音业务归桌宠插件；主进程不拥有语音业务，`apps/desktop/src/voice/ipc.ts` 只接收隐藏音频 renderer 的采集就绪/数据/停止/错误、设备列表与播放完成回执，并交给对应原生资源所有者（录音器、`native/audioPlayer.ts`）。

桌宠形象由独立插件提供：`desktop_pet` 拥有绑定、气泡、语音和直播，`pet_codex_sprite`（精灵图）与 `pet_2d`（2.5D）各自拥有素材与实际 surface，通过模型服务和带实例身份的呈现回报与桌宠协作。共享气泡、拖动、菜单与呈现协议是桌宠的 `plugins/desktop_pet/provider/` 导出，形象插件以 `@shiori-plugin/desktop_pet/provider` 引用。候选形象隐藏加载，成功后才交接；宿主 `surface.lifecycle` 事件报告真实窗口关闭或 renderer 失效。参见[插件边界决策](../../decisions/2026-11-09-desktop-pet-2d-providers.md)与[代码复用归属](../../decisions/2026-11-11-plugin-code-sharing.md)。

## 数据流

renderer 发出请求，经 preload/主进程 bridge 的本机 WebSocket 到 Python 共享 `request_dispatcher.py`，再由 `DesktopBridgeRequestRouter` 交给单一领域 handler；handler 调用 owning service，presenter 将结果转换为共享类型。响应只返回发起连接；任务事件由共享服务广播，每个连接使用独立有界发送队列。断开或慢连接只清理自身的 reader/writer，不关闭服务、不取消已接纳回合，也不阻塞其他连接。设置写入继续使用同一个 `RuntimeSettingsApplication` 事务锁。

Electron 只在私有 stdout 消费一次 `bridge.listening` 地址/凭据，完成 WebSocket 首帧认证后检查 `health`；这些凭据不传到 renderer。socket 断开时，未决请求返回结果未知，不自动重放；后台保留子进程并重新连接，恢复时发布 `bridge.ready`。完全退出时由主进程关闭 stdin，后端再统一关闭连接、服务和 runtime。旧 JSON-lines stdio 作为显式兼容传输保留，并复用同一服务；所有进程管道使用 UTF-8，避免 Windows 活动代码页损坏中文。

连接还登记自己成功打开的插件通信 `(generation, owner)`。断线仅回收这些上下文，并及时结束依赖该离线 provider 的请求；断线后才完成的 `open` 当场回收。清理遍历当前和排空中的服务，但只匹配精确 generation/owner，不按重连前后可能相同的 renderer 标识批量删除其他连接的上下文。

图片等本地资产通过专门的 registry/transport 暴露，不直接把任意文件路径交给视图。Story 生成的背景和 CG 资源使用资源模型的 `path` 字段进入授权集合，由插件宿主服务 `host.assets.url()`（preload 本地资产缓存）转换成 `shiori-asset://` URL 后再渲染；资源文件本身仍由 `LocalAssetRegistry` 和资产协议校验。

Story 插件（`plugins/story/`）依赖 NovelAI，进入其全屏插件导航页（`navPage.presentation: "fullscreen"`）时才挂载 `StoryPage`、`useStoryController` 和 `useStoryWorkspacePresentation`，业务 RPC 与事件统一经 `plugin.story.*` 分发；首次读取故事列表的过程直接呈现主菜单加载页，不额外再发起一次主菜单加载。主菜单阶段只有“Read story list”和“Prepare menu”两项，进入已保存剧情时依次使用“Read story”“Restore progress”和“Prepare stage”，不把“Complete”当作额外阶段。加载页的标题、阶段、状态、进度和重试文案统一使用英文。每个真实阶段至少保持 900ms：当前阶段显示旋转箭头，阶段完成后才切到下一阶段并显示勾选；进入 `menu-ready` 或 `opening-ready` 后再短暂停留 420ms，把全部真实阶段显示为勾选，等待阶段保持静止。游戏页左上角时间信息右侧同步显示持久化的当前场景中文名。Director 每次提交同时产生持久化的 `current_scene`（稳定 `key`、中文 `name` 与实际在场 `character_ids`），每个 Story 视觉资源保存 `sceneKey`；舞台只接受属于当前场景的资源，场景切换后不会继续显示上一场景 CG。当前场景的 `character` CG 只显示 CG；当前场景的 `scene` CG 在正式角色属于该场景时叠加当前差分立绘；当前场景没有可用 CG 时使用纯黑舞台，不显示菜单默认背景或角色立绘。同一场景已有成功的角色 CG 后，后续自动角色视觉请求不再重复创建资源，继续显示当前角色 CG；只有新的 `scene` 视觉资源才会把舞台切回无角色场景 CG。载入剧情列表在标题下显示持久化的当前故事日期、时间段和中文场景名。Director 和 Story 读模型都会拒绝或兜底非中文场景名，界面不会显示内部英文 key。进入 Story 时会等待开场 `background` 资源完成；后续 Director 在重要视觉节点返回 `visual_prompt` 后异步创建 `cg` 资源，不阻塞已提交剧情。两类资源共用 Story 图片生成链路，完成后都进入 Story visual gallery；失败可单独重试且不影响已提交剧情。CG 重试和重新生成都会先把资源持久化为 `generating` 并广播状态，但保留该资源最近一次成功的 `path`，因此同一场景的当前 CG 会一直显示到新图完成；生成成功后再原地写入新路径，生成失败则保留旧图并持久化错误码。加载页不提供额外返回入口，错误状态只保留重试操作。阶段仍由真实 bridge 操作推进，而不是用展示层计时器伪造完成状态。

桌宠拖拽不经过 Python bridge：桌宠 surface（`plugins/desktop_pet/provider/usePetInteraction.ts`）在按下时调用 `surface.beginDrag(偏移)`，此后由主进程 `DesktopSurfaceHost`（`apps/desktop/src/surface/host.ts`）以 60Hz 跟随原生光标写窗口位置，renderer 不逐帧上报坐标；surface 只用指针水平位移切换 Codex 图集的 `running-left` / `running-right` 行并采样松手速度，`surface.endDrag(velocity)` 后由主进程做惯性滑行。窗口停稳后主进程把 settle 转发给插件后台，精灵提供者将 settle 回报桌宠，桌宠按角色与显示器保存位置。右键菜单项由桌宠导出的 `PetShell.tsx` 定义，主进程只负责弹出原生菜单；未发生拖动的双击才恢复主窗口。

角色通过 `pet_action` 操控桌宠时，工具 schema 会按当前回合的角色和渠道动态投影桌宠状态：桌面端角色可看到桌宠开关、当前绑定桌宠包和包声明的动作名及其精灵状态；外部渠道会明确标记为不可用。动作名来自角色素材包的 `actions` 映射，工具执行层仍会再次校验角色绑定、开关、渠道和动作支持情况。

角色回复气泡由 `plugins/desktop_pet/background/` 拥有：消费普通聊天和主动消息，按绑定角色过滤，管理五秒计时、锁屏暂停与关闭，并通过通用 surface retained state 保留显示内容。关闭走桌宠自有 `bubble.dismiss` RPC；宿主仅广播 `system.lock-state`，不维护 observation 专用气泡通道。语音状态仍优先覆盖普通回复展示。

按需屏幕识别由「24h视奸插件」（`screen_perception`）提供。截图、只读模型分析与 `observe_screen` 工具均在插件内，使用当前角色身份和视觉模型；停用插件撤销工具及活动分析，桌宠气泡不受影响。旧 observation 分析/记忆 RPC 与无生产调用的记忆写入代码已撤除，持续感知和存储策略留给 #292。`observe` 继续只负责运行遥测。

## 配置生效与任务版本

设置通过 `runtime.apply` 提交 TOML 草稿、预期 generation、操作 ID 和待更新的角色模型绑定。后端先解析和准备候选资源，再使用配置事务记录提交配置及模型绑定，最后发布新的 generation。`runtime.status` 同时返回生效配置文本和 generation，避免读取到不匹配的文件与版本。失败保留旧 runtime 和界面草稿；同一操作 ID 重试不会重复提交。启动前恢复中断的文件事务。

空模型注册是合法启动状态。角色管理、会话浏览和健康检查保持可用；只有实际调用模型的能力返回模型配置错误。显式未绑定角色不会在启动或首次注册模型时被自动补绑。

bridge 连接、会话存储和角色执行锁在进程内保持稳定。聊天、Story、语音、后台子任务、事件后处理及自动图片任务持有开始时的 runtime 引用；旧版本在引用释放后清理。任务列表和取消操作覆盖尚未结束的旧版本。设置应用不会重启 bridge 或重载窗口。

未变的渠道连接复用；同名账号或连接配置替换先暂停新任务进入，等待已接受任务和出站队列完成，再切换连接并提交配置。bridge 在等待期间保持在线，现有任务不会被取消。桌面新任务返回 `runtime_reloading`，不会在客户端报告失败后延迟执行；`runtime.apply` 等待实际提交结果或进程退出，不套用普通请求的 30 秒超时。移除渠道时，旧任务仍可完成已有回复。连接启动或提交失败会恢复旧连接；无法恢复的连接返回降级详情。

各渠道插件（Telegram、QQ、QQBot、飞书）经 `ChannelIntake` 在暂停期间使用有界入站缓冲，复用连接在提交后继续处理。旧账号连接即将关闭或缓冲已满时，通过该原始连接明确提示消息尚未处理、需要重试；不把旧账号消息投给新账号。候选恢复接收与提交之间没有异步让出，提交失败会先重新暂停候选，再回滚连接。

向量库的模型或维度记在该库的 `embedding_fingerprint`（并核对 `vec_items` 声明维度）。与当前 `default_memory` 插件配置不一致时，插件启动失败，插座为空，不会自动重建或清除向量；对话仍继续。缺向量凭据同样不启动引擎。凭据、连接地址及兼容的记忆配置随新的 runtime 实例由插件 setup 读取。

## 修改影响

- 修改 Windows 发版链路：同步检查 `apps/desktop/scripts/`、`.github/workflows/windows-release.yml`、Electron runtime paths、sidecar 启动参数、版本元数据和 checksum 产物；不要把真实 Windows 安装/升级/卸载验收误认为布局校验。

- 修改 bridge 请求：同步检查 dispatcher、request router、所属 request handler/service、presenter、Electron client 和 renderer 调用方；不要把领域分支重新加入 `DesktopBridgeService.handle()`。
- 修改共享类型：检查 Python models/presenter、`apps/desktop/src/bridge/shared.ts`、renderer `shared/types.ts`。
- 修改会话切换：检查 bridge 事件优先级、Session cache、聊天消息连续性和导航历史。
- 修改角色 CRUD：复用统一刷新/派生状态流程，避免各页面重复“调用、刷新、同步、导航”。
- 修改桌宠拖拽：同步检查共享 surface 外壳的 `usePetInteraction`、主进程 `DesktopSurfaceHost` 的拖拽/惯性原语与 settle 转发，以及 桌宠呈现回报处理，并验证窗口位置会按角色与显示器保存。
- 修改桌宠绑定或托盘开关：同步检查插件 RPC `binding.get` 与 `background/binding.ts` 的解析、桌宠插件设置持久化，以及经 `ctx.tray.setEntry` 贡献的托盘条目（主进程 `tray/registry.ts` 只保存插件条目）。
- 修改屏幕识别：检查 `screen_perception` 插件工具注册与卸载、角色会话中的 `role_id`、渠道回合、截图获取和视觉模型选择。桌宠开关与回复状态不决定屏幕工具是否可用。
