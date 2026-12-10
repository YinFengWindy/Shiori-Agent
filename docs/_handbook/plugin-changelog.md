# 插件变更

SDK 源版本是 `packages/sdk/python/shiori_sdk/_version.py`。现行自定义 A.B.C 规则中，A 是代际、B 可破坏、C 是同一 A.B 线内的兼容更新；详见 [版本规则](../decisions/2026-11-05-sdk-version-policy.md)。这里只记定版变更，不设 Unreleased 批次。4.0 及更早条目保留其发布时的历史约定。

## 4.2.1

- 前端 SDK 导出 `CredentialInput`。凭据默认隐藏，每个字段用自己的眼睛按钮切换可见性。插件通过标准 input 属性接入已有的编辑和保存逻辑。使用该组件的插件需声明 SDK `>=4.2.1 <4.3.0`。

## 4.2.0

- **破坏性变更**：`PluginUiModule.settingsSection` 仅接受 `{ kind: "component", label, component }`。原先注册 `kind: "schema"` 的插件若需要设置页，改为提供自己的组件；无需设置页则删除该注册。仅声明 `config_model` 不会创建设置入口。后端配置模型和插件的 `host.config` 读写契约不变。
- manifest 保持 `api: 4`。新插件默认声明 `sdk: ">=4.2.0 <4.3.0"`，Python 与 frontend peer 使用对应的显式范围。现有插件先核对 UI 注册，再更新兼容声明。

## 4.1.3

- 前端构建支持本地 `?url` 静态资源及 `?worker&url` 独立 Worker。内置构建资源由 `shiori-plugin://host/assets/` 的固定目录提供；外部插件继续按 token、路径与已批准内容快照校验。
- 插件资源增加 WASM 和 `.task` 模型类型；CSP 为本地 Worker 和 WebAssembly 增加明确许可，不开放远程脚本或 JavaScript `unsafe-eval`。没有新增 Key、Protocol 方法或运行层。

## 4.1.2

- 新增 `nativeAudioPlaybackEvent`（`native.audio.playback`）和 `NativeAudioPlaybackPayload`。仅播放所属的 background 实例通过已有 `hostEvents.on` 接收实际开始、RMS 音量与结束；事件携带 owner、generation、playback_id 和可选 request_id，结束包含原因。
- `NativeAudio.request_id` 为可选调用方关联号；已有 `audio.play(audio)` 签名保持兼容。宿主在唯一实际播放链路采样，不另播音频；排队和解码期间不发布已开始事件，取消、失败和结束均复位音量。

## 4.1.1

- `SurfaceSpec.visible` 是可选的初始可见状态，默认 `true`。设置为 `false` 时，renderer `ready()` 仍会重放状态，但须由 background 显式 `show()` 才显示，支持模型准备完成后的窗口交接。
- 新增 `surfaceLifecycleEvent`（`surface.lifecycle`）和 `SurfaceLifecyclePayload`。background 通过已有 `hostEvents.on` 接收窗口 `unavailable` / `closed`，按 `plugin_id`、`surface_id`、`window_id` 识别自己的实例。事件不携带角色或模型业务数据。

## 4.1.0

- **breaking**：删除 `Processes.mcp` / `PROCESSES.mcp` 及宿主 MCP 工厂，不保留转发兼容壳。MCP、Browser Use、Computer Use 直接使用内部 `shiori-mcp-client` 包，注入已有 `PROCESSES.spawn` 取得宿主进程与 Windows Job 所有权。
- `shiori_sdk.mcp` 的 `McpSession`、`McpToolInfo`、`McpToolError`，`shiori_sdk.mcp_result.decode_tool_result` 和 `FakeMcpSession` 迁到 `shiori_mcp_client` 及其测试支持；通用 `ToolResult`、`MCP_TOOLS` 和进程原语保持原契约。客户端库版本仍为 0.1.0。
- 按用户确认的新规则提升 B，本次使用 4.1.0。manifest 仍为 `api: 4`。三个客户端插件与内部库要求 `>=4.1.0,<4.2.0`，manifest 为 `>=4.1.0 <4.2.0`；其他已核对插件可覆盖 `>=4.0.0,<4.2.0`。没有给旧外部声明添加隐式上限，也不批量提升插件版本。
- 本次准备源码与构建产物，不代表已发布注册表或标签。已发布 4.0 和更早产物与历史记录不改写；此前未合入的 5.0 方案从未发布。内部客户端仍由私有 wheelhouse 和冻结构建交付，不新增 worker 或通用 ZIP 依赖安装器。

## 4.0.0

- 存储位置（2026-11-04）：scene、schedule、mcp 的状态文件与 proactive 的两份诊断日志统一到各自 `plugin-data/<id>/`。bootstrap 冷启动迁入五个固定旧文件；已有新目标优先，旧来源核对后归档，失败阻止启动。此项修订下文 P6s 保留 `schedules.json` 旧路径的约定；文件格式与 SDK 接口不变，详见[存储决策](../decisions/2026-11-04-plugin-storage-paths.md)。

- P8b-4（#981）：宿主删除重复的生命周期状态与句柄，对外始终派生七种展示状态。重载替换期间为 `BLOCKED` / `not_started`，设置页不显示问题文案。清除准入后的默认启用目标可首次激活，等待它的消费者保持启用；信任保存后首次激活失败分别显示 `activation_failed` 或 `plugin_restart_required`。setup 失败（含未声明渠道）统一用内核 `setup_failed`；渲染失败保留 `renderer_<kind>_failed`，清理不完整统一用 `rollback_cleanup_failed`。`Kernel.plan` 清除已解除且未运行的排除状态，保留运行实例和清理错误；渲染失败先等转换锁再核对令牌。

- **breaking**（P8b-3，#980）：4.0 发布前将 `Kernel` 收敛为原语，删除 `start` / `reload` / `stop` / `reload_closure`、构造参数 `drain_timeout` 与内核导出的 `DRAIN_TIMEOUT`。宿主自行按计划顺序激活选中的插件，测试使用 `shiori_sdk.testing.kernel.KernelHarness`；测试 harness 的默认排空仍为 60 秒。`Kernel.drain` 必须显式传 `timeout`，对已持有 scope 的插件再次 `activate` 抛 `already_running` 并保留原实例。启动失败但仍启用的插件继续参与重复提供、冲突与替换判定，代内启用结果与重启后的相同启用集合一致。
- P8b-3 保留失败回滚的重启屏障：`Kernel.deactivate(plugin_id, failure=None, error=None)` 可记录运行后的失败，释放 scope 后保留失败诊断、原始错误和清理错误，并发 `PluginFailed`；未传 `failure` 时仍为普通 `STOPPED`。渲染入口回滚使用该原语，`Kernel.plan` 不覆盖 `FAILED` 状态中的清理错误，宿主继续展示 `RESTART_REQUIRED`；引入或解除重复提供冲突不能让 setup 或渲染入口回滚清理失败的插件自动重试。

- **breaking**（P8，#909）：在 4.0 发布前删除无调用者的 `STORAGE` Key、`PrivateStorage.migrate_data` 及宿主/fake 的对应供给。插件私有路径直接使用 `shiori_sdk.storage.plugin_data_dir`，JSON 状态用 `KV`；记忆端口 `MemoryStorage.resolve_config` / `open_database` 保留。0.5.x 的 `plugin-data/<id>/`、kv、配置与启用状态不变，不复制旧数据。

- P7-6（#967）：同代码插件重载会重挂受影响的设置/导航/角色设置/图片动作/surface 子树，并重置 surface 错误边界；组件私有状态重新创建，宿主角色草稿和持久偏好保留。复用已求值模块与 CSS，无变化配置及无关插件重载不重挂旁观实例。真实 Electron 验收保留通用音频能力：使用生成的 WebAudio 输入和 loopback 协议服务，经过实际语音插件、聊天分发、采集/播放、取消和重复启停；不代表物理麦克风、真实模型或冻结包验证。
- P7-6 回滚恢复：setup 或配置提交失败后，按旧配置重新创建的完整闭包也经 `plugins.reloaded` 更新前端 owner；通知先于原失败响应，调用方在 drain 后取消仍发布恢复结果。部分恢复失败按实际名册停用对应贡献；新配置不保存，drain 拒绝不替换实例。

- **breaking**（P7-5，#966）：插件 RPC、事件和后台请求的 wire 名从 `plugin.<id>.<method>` 改为 `<pluginId>.<method>`，没有旧前缀别名；插件侧的 scoped client / RPC 注册仍传局部名称。宿主 `plugin.config.*`、`plugins.*` 等管理命名空间保留，冲突插件 ID 在准入时拒绝。通信处置保留原因：重载为 `plugin_reloading`（“插件正在重载”），其余为 `plugin_unavailable` 并带 `details.reason`（`context_disposed` / `plugin_disabled` / `bridge_exited` / `runtime_replaced`）。重载发布继续使用 `plugins.reloaded`，payload 的 `disabled_plugin_ids` 区分停用与重挂；无变化的配置发布保持 client。
- **breaking** P7-4（#965）：所有内置前端统一具名导出和单份构建清单；外部包只接受单个 `frontend` 契约，删除 `renderer` 与顶层 `peer_dependencies`。源码 npm `peerDependencies` 进入构建产物 `frontend.peers`，React/React DOM/SDK 均在安装前校验。桥接只下发单个 `frontend_grant`，各窗口选择自身贡献，激活、信任和资源撤销边界保持。通用录音和播放按已确认 D12 修订留在宿主。

- P7-1（#962）：`shiori_sdk.session_keys` 提供纯函数 `role_session_key`、`is_role_session_key`、`role_id_from_session_key` 和 `ROLE_SESSION_PREFIX`。宿主、proactive 和渠道 helper 共用角色会话格式，不需要为拼 key 注入 `SESSION_STORE`。已有 `SESSION_STORE.role_session_key` 保留并委托到相同实现，数据 key 不迁移。生成和解析保留去外围空白的语义，识别函数仍按原始 key 检查前缀和非空后缀，不代替角色或规范 key 校验。
- **breaking**（#963 P7-2）：删除 `PROACTIVE_HOST.builtin_skills_dir`。内置 Drift skill 随 proactive 的 Python wheel 和桌面插件资源分发，普通聊天经插件 `TurnStarting` 识别包内技能提及，再由 `PromptRendering` 提供技能目录与显式激活内容；宿主与插件共用 `shiori_sdk.skills.collect_skill_mentions`，工作区同名技能继续优先。插件停用后不再提供这些技能，角色 drift 状态仍只写入原角色目录。
- P7-3（#964）：`frontend.entry` 支持 `ui`、`background`、`surface` 具名导出，TypeScript SDK 提供 `PluginFrontendModule` 类型。外部构建将入口编译为一个 ESM，自动写入导出名与 CSS；包验证、共享依赖校验、资源授权和激活回执贯通这一入口。模块求值不启动贡献，各窗口只挂载对应导出。P7-4 已删除旧入口适配。

- P6b-6（#907）：主动说明从核心提示词移到 proactive 的 `PromptRendering` 贡献，按当前角色给出 `roles/<id>/PROACTIVE_CONTEXT.md`；插件停用后不再注入。宿主 presence 收口到 `SessionManager.presence`，SDK `SESSIONS.presence` 不变。保留 `SCENE_HOST.on_published`：它等后台接手，时机晚于进程资源发布，见[评估](../decisions/2026-11-02-p6b-publication-and-cleanup.md)。


- **breaking**（P6b-5，#907）：主动角色设置面板归 `plugins/proactive/ui`，通过 `roleSettings` 的 `storage: "plugin"` 挂载；核心 `roles.update` 拒绝 `proactive` 字段，前端 SDK 删除 `RoleProactiveConfig` / `RoleProactiveCandidate` 和角色响应中的该字段。插件投影进入 `plugin_state`，`plugin.proactive.settings_set` 通过 `ROLES.plugin_settings` 写原角色 JSON 的同一字段；核心不再解释其配置内容。
- `roleSettings` 新增可选 `save(roleId, values, previous, client)` 与 props `devMode`。RPC 保存发生在核心保存之后，失败保留插件草稿、更新核心基线并提示部分成功；原有无 `save` 贡献的原子扩展事务不变。主动 RPC 只合并已编辑字段并保留最新 overrides 等未编辑内容；禁用插件后面板消失、数据保留。


发布通过 `sdk-v4.0.0` 标签工作流完成；只有 npm 与 PyPI 两端成功才算 SDK 发布完成。桌面发行使用定版 SDK，不能分发重构中间态。

- manifest 只接受 `api: 4`，并要求 `sdk` 最低约束。基线是 `>=4.0.0`。
- 删除 `runtime_api`。SDK 版本就是唯一版本号。
- `SESSIONS.presence`、`ROLES.plugin_settings`、`CONVERSATION.deliver_initiated_reply` 和 `InitiatedMessageCommitted` 进入 4.0 基线。`ROLES.plugin_settings` 写入 `proactive` 时清空已退役的 `candidates`，与桌面保存角色一致。
- `SESSIONS.presence` 新增 `most_recent_user_at()`：所有会话里用户最近一次发言的时间（#907 P6b-1a，主动循环的传感器用它）。宿主旧的 `proactive_v2` 心跳存储删除，核心与主动循环都改用 `SESSIONS.presence`，存储列不变。
- `CONVERSATION` 由宿主按代提供。`deliver_initiated_reply(reply: InitiatedReply) -> InitiatedDelivery`：`InitiatedDelivery` 是 `message_ids`（已提交的消息 id，按顺序）与 `complete`（整条回复都发出并落库）。`complete=False` 不是错误：单条回复被传输层拒绝（桌面没有接纳）时返回空 id，什么都不落库；序列被该聊天里的用户新消息、角色删除或关掉自然聊天打断时返回已发出并落库的前缀（可能为空），其余丢弃。投递角色由 `session_key` 决定，只接受规范的 `role:<role_id>`（带空格等非规范 key 抛 `ValueError`），目标必须是该角色能到达的（自己的桌面，别的角色的桌面在打开会话前就抛 `ValueError`，单条和序列都什么都不写、连序列的工具事实也不落库；经自己在线账号到达的绑定用户私聊，或经自己账号发出的 `account_target`）。`InitiatedReply` 带 `session_key`、`content`、`source`、`channel`、`chat_id`、`mood`、`thought`、`expected_mood_updated_at`、`moods`，以及可选的 `media`、`messages`、`account_channel` + `account_target`（SDK 的 `AccountTarget`，两者同时给或都不给）、`tool_facts`。`expected_mood_updated_at` 与 `moods` 取自工作开始时的 `CONVERSATION.reply_state`：心情按 `moods` 校验；之后被动回复已经写入更新的心情时，单条回复抛 `ValueError`，不发送、不落库、不覆盖心情；序列照常发出并落库，但不覆盖更新的心情（与现有自然回复一致）。`messages` 非空时 `content` 必须等于这些文本以空行拼接的结果，并且角色开启了自然聊天；否则分别抛 `ValueError`、`RuntimeError`。媒体挂在第一条上。`tool_facts` 只能跟着这段序列，否则抛 `ValueError`。序列投递需要运行时租约或已经绑定的渠道序列所有者。非角色会话、角色不存在、桌面目标不属于该角色、形状错误都在打开会话前抛错；心情校验失败在发送前抛错。发送失败或中途被拒会抛错：单条回复不落库；序列已发出的前缀保留落库并已发事件，桌面序列第一条就被拒时抛错而不是返回空结果；账号发送失败或结果未知的消息作为 `delivery_status=failed` / `uncertain` 的投递记录留在会话里，不进对话历史。落库的消息一律标 `proactive`、来源 `proactive`、`tools_used=["message_push"]`，不写 evidence item id；`source` 只进 `InitiatedMessageCommitted`。 部分回复已经落库之后，调用方任务被取消也不会丢掉结果：返回已落库的部分，取消在调用方下一次 `await` 时再抛出；还没有任何落库时取消直接传出。整条回复都已落库后抛出的任何异常（宿主自己的收尾：presence、好感记账、重新取得角色闸门、最终心情写入、提交事件）都只记日志，结果仍是 `complete=True`，期间收到的取消仍在调用方下一次 `await` 时抛出；其余异常都表示回复没有完整落库。`reply_state(role_id) -> RoleReplyState`（`moods`、`mood_updated_at`）读该代角色会话的心情目录和已存心情时间，角色不存在抛 `ValueError`；调用方在工作开始时把这两个字段抄进 `InitiatedReply`。
- 同一次大版本内，已有 Key 不再加方法。新能力用新 Key 或新 Event。
- 运行时契约长文改为本目录的[指南](plugin-guide.md)、[生命周期与准入](plugin-lifecycle.md)、[前端契约](plugin-frontend.md)和生成的 [API 参考](plugin-api.md)。
- `shiori_sdk.testing.bridge` 移到 `shiori_host_testing.bridge`。
- P6a 新增 Key（`shiori_sdk.core`）。插件提供、核心消费：`REPLY_POLICY`（natural_chat）、`SCENE`（scene）、`AFFECTION`（affection）。宿主提供：`SCENE_HOST`、`AFFECTION_HOST`、`MCP_TOOLS`。`SCENE_HOST.on_published` 让场景插件在本代发布时开始观察，代内重载或启用时立即开始。
- `InitiatedMessageCommitted` 是 kw_only，字段是 `session_key`、`channel`、`role_id`、`thread_id`、`source`（必填），以及 `chat_id`、`assistant_response`、`tools_used`、`message_id`。订阅方需要近期历史时按 `session_key` 与 `thread_id` 调 `CONVERSATION.recent_thread_messages`。`source` 的约定：插件经 `CONVERSATION` / `PROACTIVE_HOST.deliver` 发出的回复是 `InitiatedReply.source`（约定为插件 id；宿主现有的主动循环与 Drift 用 `"proactive"`），宿主推送（`push_sync`）是 `"push"`，工具名放在 `tools_used`。**`ProactiveMessageCommitted` 删除**（4.0 不含别名），scene 与 desktop_bridge 改订阅 `InitiatedMessageCommitted`（从 `shiori_sdk.core.conversation` 导入；`shiori_sdk.role_events` 不再导出它）。`push_sync` 把宿主推送的正文、`chat_id`、工具名和消息 id 填进这个事件；因此 scene 会观察到带正文的宿主推送。进行中回合的草稿仍不立刻发出。
- `AFFECTION.handle_proactive_sent` 改名为 `handle_initiated_sent`。
- 新增宿主 Key `PROACTIVE_HOST`（`shiori_sdk.core.proactive_host`，#907 P6b）。跑回合和投递钉住当前发布代；读取用当前租约的代，没有租约就用发布代，并且不等待准入。端口本身跨代。方法：回合 `run_tick`、`passive_turn_busy`；补全 `complete`（`max_tokens` 默认本代配置，`call_purpose`，`defer_tool_argument_errors` 时参数解析失败的 `CompletionToolCall` 带 `raw_arguments` 与 `arguments_error`、不能执行；角色模型快照只在 `run_tick` 的 `operation` 内生效，`disable_thinking` 只在没有 API key、走本代自身 provider 时起作用；`natural_draft` 为真时把补全变成已打开自然计划的草稿：校验 `message_push` 的 `messages`，最多做一次格式纠正，计划保留 provider 响应，没有打开的计划抛 `RuntimeError`）；工具 `execute_tool`（核心检查与 `ToolCalling` 链都看得到；`text` 是工具返回值的 `str()`；在有计划的自然回复作用域里，调用和结果文本记成计划上的工具事实，`message_push`、`finish_turn`、`finish_drift` 除外）、`run_host_tool`（只能在 `execute_tool` 的 invoker 里、对核心校验刚放行的那个工具名调用，其余调用抛 `PermissionError`、不执行任何工具；以角色的用户语境运行本代注册的工具：工具从执行上下文取的角色、回合会话和线程分别是该角色、它的角色会话和桌面线程，模型改不了，其余上下文一概不给）、`tool_schemas`、`mcp_server_names`、`mcp_tool_names`、`require_channel_account`；自然回复 `natural_chat_enabled`、`begin_natural_reply`、`natural_reply_scope`（整个 tick 一个作用域，结束前提交工具事实，计划被作废时也提交；作废时抛 `NaturalReplyInvalidated`）、`reply_invalidated`、`natural_reply_active`、`natural_reply_properties`、`natural_reply_messages`、`retarget_natural_reply`、`retarget_natural_transport`；投递 `deliver`（计划外与 `CONVERSATION.deliver_initiated_reply` 相同；在当前任务已打开的自然计划里，这条单条草稿经该计划发出，不另开作用域，发出的是计划从 `complete(natural_draft=True)` 接受的消息列表；`session_key` 必须是作用域的会话，`channel` / `chat_id` 必须是作用域打开时或最近一次 `retarget_natural_transport` 指向的会话，带 `messages`、`tool_facts` 或账号目标的回复也拒绝，都在写入前抛 `ValueError`；取消与收尾失败的语义同 `CONVERSATION`，计划被打断也算调用方的取消）；读取 `user_at_desktop`、`candidate_chats`、`last_user_message_at`、`recent_activity`、`recent_messages`、`recent_proactive_messages`（`ProactiveHistoryMessage` 只有 `content` 与 `timestamp`）、`compile_role_prompt`、`validate_reply`（心情目录是调用所在那一代的 `CONVERSATION.reply_state`）；Drift 文件工具 `file_tool_schema`、`run_drift_file_tool(role_id, name, arguments)`（与 `run_host_tool` 一样只能在 `execute_tool` 的 invoker 里、对刚放行的工具名调用，否则抛 `PermissionError`；目录由宿主按角色算出 `roles/<role_id>/drift`，`write_file` / `edit_file` 与相对路径的 `read_file` 都限制在其中，越界返回工具的错误文本、不写文件；`read_file` 的绝对路径照读）；`web_fetch_available`、`fetch_url`、`tool_resource_scope`、`configured_max_tokens`（有租约读租约那一代的配置，否则读发布代，不等待准入；都没有时抛错）。MCP stdio 会话用 `PROCESSES.mcp`，端口不另开。`run_tick` 在角色会话键 `role:<id>` 上设置错误归因。好感提示用 `AFFECTION.render_prompt`，近期语境用 `RoleMarkdownMemory.read_recent_context`，角色主动开关与配置用 `ROLES.plugin_settings(role_id, "proactive")`，端口不重复提供。
- 新增事件 `RoleCreated`（`shiori_sdk.role_events`，与 `RoleDeleted` 对称）：角色记录和会话创建成功后发出，创建失败不发。没有监听器也能创建（删除仍要求监听器）。
- 前端新增 UI 槽 `roleAffection`（角色页好感 tab）与 `chatAffection`（聊天状态栏里的好感区块：关系标签、好感条、寂寞值）。两个槽都注入 `client` 与 `host`；props 只给定位用的标识：`roleAffection` 是 `{roleId, bridgeReady}`，`chatAffection` 是 `{roleId}`（`PluginChatAffectionComponentProps`）。插件经自己的 RPC 取数（好感插件是 `history`、`chat_status`、`stage_prompts_get/set`），按 `host.onEvent` 收到的 `session.updated`（`payload.role_id`）刷新；宿主不读、不转发插件数据。
- **breaking**（前端）：`RoleRecord` 与会话 metadata 不再带 `relationship_snapshot`、`loneliness_runtime`、`affection`；SDK 删除 `RelationshipSnapshot`、`LonelinessRuntime`、`RelationState` 类型。`AffectionSummary` 保留，由好感插件的 RPC 返回。桥接与会话不再把这些数据写进会话 metadata；会话库打开时一次性删掉已存会话 metadata 里的这三个键（见[生命周期](plugin-lifecycle.md#启动时的配置迁移)）。
- 好感插件在每次寂寞心跳（同时结算衰减）和关系快照刷新后发 `plugin.affection.chat_status.changed`（`{role_id}`），聊天侧栏据此重新读取。
- `AFFECTION` 只保留核心实际调用的方法（提示、记账、场景与主动策略、记忆整理后的快照刷新、初始化）；`AFFECTION_HOST` 删除 `save_session`，`AffectionSession.metadata` 只读。
- **breaking**：删除 `SCENE_OBSERVATIONS`（`scene_observations`）、`shiori_sdk.roles.SceneObservations` 与 testing 里的 `FakeSceneObservations` / `fake_scene_observations`。改用可选注入 `scene`，`get(SCENE)` 为 `None` 时不登记需求。
- 系统插件 `natural_chat`、`affection`、`scene` 默认启用。外部插件 `mcp` 新装默认关闭；`mcp_servers.json` 里已有服务器、且 `[plugins.mcp]` 未显式写 `enabled` 的工作区，启动时一次性写入 `enabled = true`（见[生命周期](plugin-lifecycle.md#启动时的配置迁移)）。`[agent.scene_observation]` 一次性迁到 `[plugins.scene]`。
- 新增宿主 Key `SCHEDULE_HOST`（`shiori_sdk.core.schedule_host`，#906 P6s-1）：`deliver` 以角色身份把消息投到计划任务的目标，`run_turn` 跑一次计划任务回合并返回回复（不投递）；两者都走当前发布代，端口本身跨代。入参 `ScheduledRun` 是一次到期执行（任务 ID 与名义触发时间决定投递去重键）。同模块导出 `scheduler_thread_id`，宿主识别计划任务线程用同一格式。
- 新增 Key `SCHEDULER`（`shiori_sdk.core.scheduler`，#906 P6s-2），由系统插件 `schedule` 提供：`create_job(ScheduleRequest)`、`list_jobs(role_id)`、`cancel_job(role_id, job_id)`，返回 `ScheduledJobInfo`。消费方 `optional_inject: [scheduler]`。调度器搬进插件，作为插件的进程资源跨代只有一份；`schedules.json` 的路径与格式不变。核心不再注册 `schedule` / `list_schedules` / `cancel_schedule`，`[agent.wiring] toolsets` 里的 `"schedule"` 保留为不注册任何东西的名字，默认值去掉它。
- **breaking**（桌面桥接）：删除 `roles.tasks.create` / `roles.tasks.update`；`roles.tasks.list` / `cancel` 只返回后台任务与记忆维护，任务对象不再有 `next_run_at`、`editable`、`schedule`。计划任务改走插件 RPC `plugin.schedule.{list,create,update,cancel}`（`list`、`cancel` 在重载暂停准入时仍可用），变化后插件发 `plugin.schedule.tasks.changed`（`{role_id}`）。
- 前端新增 UI 槽 `roleTasks`（聊天右栏「任务」面板里的计划任务区块，`PluginRoleTasksComponentProps`）：props 是 `{roleId, view, onViewChange}`，`view` 为空时区块作为任务列表的一组，否则区块自己定义的视图占满面板，宿主只保存这个值、换角色时清空。SDK 新增导出（renderer peer ABI）：`chatSidebarPanelClass`、`chatSidebarHeaderClass`、`chatSidebarScrollableClass` 与 `DetailRow`（宿主原有，移进 SDK 共用；面板改用新语义 token `--color-bg-glass-soft` / `--color-border-glass`，即 `bg-surface-glass-soft` / `border-line-glass`），以及任务面板的组头与行 `roleTaskGroupHeadClass`、`roleTaskGroupCountClass`、`roleTaskRowClass`、`roleTaskRowTitleClass`、`roleTaskRowSummaryClass`（宿主后台/记忆组与插件计划任务组共用）。
- 新增宿主 Key `MARKDOWN_MEMORY`（`shiori_sdk.core.markdown_memory`，#907 P6b-3）：`role(role_id)` 返回 `RoleMarkdownMemory`（角色不存在时 `None`），有 `read_long_term`、`read_self`、`write_self`、`self_seed_pending`、`snapshot_pending`、`commit_long_term(content, *, history_entry)`、`rollback_pending_snapshot`、`read_recent_context`、`read_state`、`write_state(key, value)`；`read_recent_context` 是当前仍可见的 `RECENT_CONTEXT.md` 正文，缺失、没有标记或已经不可见时为空，角色已删除时 `role()` 仍是 `None` 且不会重建记忆目录。`default_self` 是 SELF.md 模板。`read_state` 不含宿主自己的初始化键，`write_state` 对这些键或不可 JSON 序列化的值抛 `ValueError`。端口本身跨代，文档路径与格式不变。
- 新增 Key `MEMORY_OPTIMIZER`（`shiori_sdk.core.memory_optimizer`，#907 P6b-3），由新系统插件 `memory_optimizer`（0.1.0，默认启用）提供：`active_run()` 返回 `MemoryOptimizationRun`（`role_id`、`started_at`）或 `None`。后台记忆整理从核心搬进该插件，整理循环是插件的进程资源，跨代只有一份；开关只看插件启停，间隔改为 `[plugins.memory_optimizer].interval_seconds`。
- **breaking**（配置）：删除 `Config.memory_optimizer_enabled` / `memory_optimizer_interval_seconds` 与 `[agent.maintenance]` 段。启动时 `[agent.maintenance]`（及顶层同名回退键）一次性迁到 `[plugins.memory_optimizer]`：`memory_optimizer_enabled = false` 变成 `enabled = false`，间隔变成 `interval_seconds`（不小于 60），与默认值相同的不写，插件表已有的键不覆盖，迁完删除旧键（见[生命周期](plugin-lifecycle.md#启动时的配置迁移)）。桌面设置页「高级」不再有后台整理记忆的开关与间隔，保存设置也不再写 `[agent.maintenance]`。
- **breaking**（配置，#907 P6b-2）：删除 `Config.proactive` / `Config.proactive_strategies`。核心不再解析顶层 `[proactive]` 与 `[agent.proactive_strategies]`。启动时 `[agent.proactive_strategies]` 的 `scene_followup` / `relationship` 迁到 `[plugins.proactive]`（与默认值相同的不写，插件表已有的键不覆盖），迁完删除旧表；顶层 `[proactive]` 整段删除并记日志，不迁入。桌面设置页不再读写这两个开关：保存不再写回 `[agent.proactive_strategies]`，`[plugins.proactive]` 随其他插件表由后端原样保留。角色 JSON 的 proactive 字段路径与格式不变；`load_proactive_config` 随主动循环进系统插件 `proactive`（0.1.0，默认启用）。
- **breaking**（#907 P6b）：删除 `SCENE_HOST.followup_wanted`、`SCENE_HOST.proactive_history` 与 `SceneHistoryMessage`。场景追问由主动插件 `SCENE.request` 登记；scene 插件按需经新方法 `CONVERSATION.recent_thread_messages(session_key, *, thread_id, limit)` 读近期窗口（只接受角色会话；与该线程回合读到的历史窗口相同，最旧在前；外部语境线程返回 `None`；`limit` 小于 1 或非角色会话抛 `ValueError`），宿主发布 `InitiatedMessageCommitted` 时不再预读历史。scene 插件新增注入 `conversation`。主动循环、Drift 与 tick 从核心搬进系统插件 `proactive`（0.1.0，默认启用）：进程内一份服务，各代只重绑已发布代的端口，每个角色一个循环，随发布与 `RoleCreated` / `RoleDeleted` 增删；循环至少每 60 秒经 `ROLES.plugin_settings` 重读一次开关与配置：开关关闭后最多约 60 秒内停止 tick、停掉 feed 轮询、断开 MCP 会话并关闭 `proactive.db`（正在执行的 tick 会先跑完）；打开后最多约 60 秒内开始调度，第一次 tick 仍按自适应间隔；配置改动在下一次检查时生效并重新计算下一次 tick 的时间。某个角色的设置读不出来只影响它自己：记日志并当作关闭，其他角色照常。`[plugins.proactive]` 的 `scene_followup` / `relationship` 由插件 `config_model` 校验（非布尔值让插件 setup 失败、`plugin.config.set` 拒绝），核心加载配置时不再校验。关掉插件后普通聊天和计划任务照常。`proactive.db`、drift 目录、presence 列和角色 JSON 的 proactive 字段不变。内置 Drift skill 的 `state.json` 写在角色 drift 目录，读 `skills/<name>/...` 时先读 drift 目录里的那份。
- `PROCESS_RESOURCES` 新增 `on_published(callback) -> 取消函数`（#907 P6b-3）：本挂接所在的代发布时同步调用一次（已发布时注册即调用）；发布时回调的异常只记日志；未发布就丢弃的代在挂接关闭时丢掉回调。`shiori_sdk.testing.process_resources.FakeProcessResources` 新增 `active` 构造参数与 `publish()`。memory_optimizer 用它等待已发布代，不再轮询 `active`。
- 代内启用或停用插件时，正在运行、用 `optional_inject` / `optional_dependencies` 依赖它的插件（及其硬依赖方）先排空，再随切换重新 setup，`was_active` / `is_reload` 为 `True`，不再保留切换前读到的可选依赖（#949，见[生命周期](plugin-lifecycle.md#启用与停用)）。
