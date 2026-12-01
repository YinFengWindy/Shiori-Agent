# 统一客户端业务接口与完整宿主功能

状态：SPEC READY。2026-12-01 维护者确认完整范围、顺序并授权拆票和开始阶段 A。总跟踪 #1049，阶段 A 重构 #1070，首项 #1071。合并每个完成 PR 仍需单独授权。

本决定修订 `2026-11-30-windows-android-clients.md` 和 `2026-12-01-shared-client-ui.md` 中只共享主聊天、保留独立手机业务投影的过渡范围。保留单一后端、现有领域服务、Windows 本地使用、远程设备认证和 C 阶段部署顺序。

## 目标与阶段

Web、Windows 和 Android 共用业务 API、展示契约与功能模块。后端根据服务端认证的调用方、对象范围和实际执行能力授权；平台标签不授予权限。窗口、文件选择、通知和系统生命周期由相应设备适配。

阶段 A 完整重构宿主业务协议、消息/事件/状态、媒体与文件交换，并迁移全部非插件宿主功能，同时交付一版覆盖这些功能、可实际操作的 mobile 界面，通过手机浏览器验收功能与公网链路。阶段 B 正式创建 `apps/android`，以既定 Kotlin/WebView 方案接齐原生能力、通知、更新与发行。阶段 C 再部署服务器/Linux/WSL。

维护者于 2026-12-01 进一步确认：**A 先完成可验收的 mobile 界面，B 再根据使用反馈逐步调整 mobile UX。** A 的导航、布局和交互按合理默认实现，不等待 B 的 UX 设计确认；发送、取消、重试、保存和错误恢复等业务交互必须能实际操作。A 共享业务 client、state、controller、控件与可复用功能视图，B 可独立调整 Android 整页布局、导航、手势、输入法和动效，不要求两端整页相同，也不把所有手机交互塞入 Kotlin。

## 全部宿主范围

聊天、思考与工具结果、取消/重试/引用、搜索与历史定位、全历史图片/CG、素材保存；角色 CRUD、资料/模型绑定、角色卡导入导出、素材库；模型注册/测试、高级/外观设置与首次配置；后台任务、身份绑定、账号通用规则、外部渠道会话/备注/成员/监听；实例设备管理、诊断/版本和插件管理外壳。

角色记忆容器、平台账号登录及定时任务块涉及插件 provider/contribution，保持真实所有权；插件页面与设备执行单列适配。不引入尚未实现的角色访谈、核心清空聊天或跨实例同步。`/undo` 仍归插件。

## 技术方向

1. 认证入口可以不同，但同一业务方法只维护一份参数、结果、错误和事件契约。保留本机私有 token 与公网 Cookie；Windows 不依赖 Tunnel 启动。
2. 同一业务 owner 直接产生公共展示模型，不再先生成包含内部信息的 Desktop DTO，再按手机字段表二次裁剪。管理详情单列结构化接口，不能返回全部 metadata/TOML。
3. 共享客户端状态拥有会话/turn/草稿/缓存/错误与恢复；壳负责导航和本机呈现。现有 createChatSession、领域服务、dispatcher、runtime lease、去重和持久化继续复用。
4. 资源有稳定身份、类型/MIME/名称/原位置；本机导入和公网上传只是在准备受管附件时的输入差异。保持设备/角色归属、撤销复检和已提交资源生命周期。
5. 协议声明属于宿主，不为此扩展插件 SDK 的 Key/capability/phase。现有 SDK 消费者通过宿主适配迁移，不偷改兼容契约。

## A5.1 的具体执行契约

两份独立方案均选择已有 Pydantic 2 的严格请求模型、共同准入和显式调用方上下文。采用其共同部分，保持业务共享而不扩大首项范围。

- Python 模型位于 `apps/backend/client_api/contracts/` 或其同职责模块，strict/extra-forbid；角色存在性仍由统一领域路径判断。
- 首批真实迁移七个已开放业务方法：`roles.list`、`session.openByRole`、`session.sync`、`session.messagesPage`、`chat.send`、`chat.operation`、`chat.cancel`。
- 由请求模型生成宿主 TS `ClientRequestMap`、`ClientMethod` 和版本常量，位于 `apps/client/src/api/requests.generated.ts`；生成器只支持当前模型实际使用的 schema，未知形状失败，提供 `--check`。插件 SDK 不变。
- 修改请求模型后运行 `pnpm run client:requests:generate`（`uv run python -m scripts.gen_client_requests`），提交模型和生成产物；`pnpm run client:requests:check` 只检查两者是否一致，不修改文件。CI 的 Python 契约检查运行同一生成器的 `--check`，防止两端使用过期请求类型。
- 调用方由服务器创建；本机 owner、paired device 与内部调用明确区分。已有 receipt scope `local` / `device:<id>` 保持，缺设备身份不能回退为 local。
- 统一 cancel 业务参数 `{role_id, turn_id}`，服务器派生 session key。旧 `PluginBackgroundChat.cancel({session_key,turn_id})` 在宿主 SDK 适配处转换，不改公开 SDK 签名。
- 正式业务校验只执行一次，dispatcher 只排队一次；不能在已持 mutation lane 的处理器里重新调用排队入口。
- 私有 native/plugin/runtime 管理操作继续走明确私有通道，未定义的公网方法一律拒绝；后续管理票以正式契约迁移，不直接放开原始 IPC。
- 发送 operation IDs 对共享 UI 保持必传行为；旧插件契约未要求的 ID 不在此票强行变成必填。内容与缺省值规范化不得改变已持久化指纹；先查 receipt，再校验可能已过期的暂存附件，保留现有时序保护。
- A5.1 统一请求与保守错误分类，实际类型化消费者同时接入。响应 DTO/事件/完整 store 在 A5.2，媒体表示在 A5.3；不把临时输出差异宣称已统一。

## 实施顺序与验证

#1071 请求/身份 → #1072 消息/事件/状态 → #1073 媒体/文件 → #1074 共享功能装配 → #1075 角色/卡片/素材 → #1076 设置/引导 → #1077 聊天辅助 → #1078 任务/身份/账号/渠道 → #1079 实例与宿主管理 → #1080 清理和 A 全功能验收。

B 的 #1082 根据 A 的实际使用反馈逐步调整并验收 mobile UX，#1054 接入正式 Android 工程，#1055 完成通知恢复，最后由 #1081 完成双端版本、打包更新和全部宿主功能验收。#1082 不阻塞 A 的界面实现和功能验收；插件适配规划 #1056 仍与宿主任务分开。

每项完成后提交可验证改动，按维护者要求顺序推进。局部定向检查守住实际协议、权限隔离、持久去重、取消和恢复；不为覆盖率加测试，不自动运行完整本地套件，保留必要 CI。Windows/手机 Web 实际操作证明 A 的完整功能与界面可用性；Android 系统能力和后续 mobile UX 调整在 B 真机验收。旧投影/解析/状态随消费者迁移删除，不将迁移层永久保留。
