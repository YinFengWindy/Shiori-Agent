# 阶段 A：Windows 与手机 Web 验收

这份手册用于最后一轮双端真人验收。阶段 A 的手机入口是浏览器：Windows 与手机连接同一个电脑后端，复用角色、聊天、设置和宿主管理业务；手机发起的 Agent 回合使用该后端的工具。Android APK、系统权限、后台通知和独立移动端 UX 留在阶段 B；服务器与 WSL 部署留在阶段 C。

源码核验基准为 A59 合并提交 `11be84ab2d2971fc8edb023575ebcf2b569b923a`，日期为 2026-12-04。A59 的 PR #1094 源提交 `d92b1445feaad8ae40cae1d63574e7f4d04c6936` 已通过 CI run `47325679907` 的 5 个作业，随后 squash 合并；两个提交号含义不同。该结果不代表后续 A510 提交已通过 CI。

**下面 15 项当前版本的真人结果全部待验收。** 早先 Joye 能回复“收到”、刷新后出现思考时间等记录只属于当时版本，不能作为本表通过证据。已有自动回归也不能证明真实手机网络、模型服务、Windows 安装包和系统保存结果。

## 验收前记录

记录实际运行版本/提交、Windows 可执行文件或源码启动位置、配置文件与工作区位置、手机浏览器版本、访问域名、网络类型以及验收时间。升级前备份当前工作区和配置；使用临时角色、可删除的附件和测试插件。涉及删除账号/角色、撤销手机自身、安装插件、更新或重启的操作，先完成只读项目，再由验收人执行。

Windows 的工作区选择仍由 [`runtimePaths.ts`](../../apps/desktop/src/runtimePaths.ts) 决定，后端按原配置和工作区启动。共享客户端没有独立的角色、记忆或配置数据库，也没有“复制一套数据给手机”的迁移步骤。原有启动恢复、历史兼容迁移和插件安装日志处理仍在 [`main.py`](../../apps/backend/main.py) 中；这不等于启动完全不写数据。核验时比较同一个工作区里的记录，不把浏览器草稿缓存当持久业务数据。

手机接入的域名、DNS、Tunnel 和配对操作见 [手机接入手册](mobile-access.md)。Windows 本机使用不依赖 Tunnel；手机跨网络访问依赖电脑、后端及接入链路在线。手机界面中的“角色手机”是外部渠道会话面板，与正在验收的 Android 设备不是同一个概念。

## 两端入口与证据矩阵

表中“回归”链接表示已经存在且与该行为对应的测试源码，**A510 本轮不重跑这些业务测试，也不把链接视为单项真人通过**。A59 自动结果来源见上文；本轮实际执行的发布边界检查见文末。共享入口装配分别在 [`WebApp.tsx`](../../apps/client/src/web/WebApp.tsx) 与 [`main.tsx`](../../apps/desktop/renderer/src/main.tsx)。

| # | 功能与 Windows 入口 | 手机 Web 入口 | 共享业务所有者 / 正式 API | 自动证据与当前真人状态 |
|---|---|---|---|---|
| 1 | 桌面后端连接、断线重连、授权隔离 | 配对页、重新连接；不兼容提示 | `ClientSessionStore`、`WebConnection`、后端共同 admission；`ready` 的连接身份、epoch、业务版本 | [连接回归](../../apps/client/src/web/connection.test.ts)、[会话身份回归](../../apps/client/src/session/clientSessionStore.test.ts)、[设备权限回归](../../tests/backend/client_api/test_access.py)。**待真人，步骤 1** |
| 2 | 角色侧栏、选择角色、聊天历史 | 角色列表、聊天页 | 共享 `RoleList`、`ClientSessionStore`；`roles.list`、`session.sync`、`session.messagesPage` | [会话回归](../../apps/client/src/session/clientSessionStore.test.ts)、[真实网关回归](../../tests/backend/client_api/test_gateway.py)。**待真人，步骤 2** |
| 3 | 聊天输入、思考/工具详情、停止、重试、引用/复制 | 同一 `ChatSurface` 和消息操作 | 共享会话发送/取消所有者；`chat.send/cancel/retry/operation`，同一正式消息和事件 | [会话回归](../../apps/client/src/session/clientSessionStore.test.ts)、[真实网关回归](../../tests/backend/client_api/test_gateway.py)。**待真人，步骤 3** |
| 4 | 文件选择、拖放/粘贴、附件发送与保存 | 浏览器选文件、上传、下载 | `ClientHost` 负责当前设备；共享附件准备与 `ClientFiles`；`files.policy/describe/discard`、`resources.describe` | [附件准备回归](../../apps/client/src/chat/chatAttachmentPreparation.test.ts)、[双端文件回归](../../tests/backend/client_api/test_files.py)、[浏览器保存回归](../../apps/client/src/web/webFiles.test.ts)。**待真人，步骤 4** |
| 5 | 角色管理 → 创建/详情/能力/素材；角色卡导入导出 | 角色管理和相同详情、素材页面 | 共享角色编辑/创建/素材所有者；`roles.create/update/delete`、`roles.assets.*`、`roles.modelOptions`、`roles.cardImport.*`、`roles.cardExport.*` | [角色创建回归](../../apps/client/src/roles/roleCreation.test.ts)、[素材回归](../../apps/client/src/roles/useRoleAssets.test.tsx)、[角色卡所有权回归](../../tests/backend/desktop_bridge/test_role_card_import_service.py)。**待真人，步骤 5** |
| 6 | 设置 → 模型、外观、高级；初次启动引导 | 设置 → 模型、外观、高级；初次配置引导 | `settingsController`、同一 `RuntimeSettingsApplication`；`settings.read/apply/operation`、`models.test/removalPlan`；设备外观偏好仍本端保存 | [设置回归](../../apps/client/src/settings/settingsController.test.ts)、[后端设置回归](../../tests/backend/desktop_bridge/runtime/test_settings_requests.py)、[引导回归](../../apps/client/src/onboarding/useOnboardingController.test.ts)。**待真人，步骤 6** |
| 7 | 搜索角色或消息、消息引用定位、返回历史页面 | 搜索按钮、命中跳转、浏览器返回 | `clientSearch`、`messageNavigator`、`ClientNavigation`；`session.search/messagesAround`，同一草稿离开保护 | [搜索回归](../../apps/client/src/search/clientSearch.test.ts)、[定位回归](../../apps/client/src/chat/messageNavigator.test.ts)、[返回/草稿回归](../../apps/client/src/navigation/ClientNavigation.test.tsx)。**待真人，步骤 7** |
| 8 | 聊天图片/CG 历史、状态面板、图片存为角色素材 | 查看聊天图片、查看角色状态、保存图片 | `chatMediaOwner`、共享 mood/thought 选择器、资源所有者；`session.imageHistory`、`roles.assets.add` | [完整图片历史回归](../../apps/client/src/chat/chatMediaOwner.test.ts)、[资源回归](../../apps/client/src/resources/clientResources.test.ts)。**待真人，步骤 8** |
| 9 | 聊天上下文指示、手动整理、`/compact` | 同一上下文指示与输入命令 | `chatContextOwner`、现有上下文整理所有者；`chat.context.status/compact` | [上下文回归](../../apps/client/src/chat/chatContextOwner.test.ts)、[实际整理与断线回归](../../tests/backend/client_api/test_gateway.py)。**待真人，步骤 9** |
| 10 | 角色任务；设置 → 我的身份；角色详情 → 账号 | 查看角色任务；我的身份；角色详情 → 账号 | `roleTasksController`、`identitiesController`、`accountsController`；`roles.tasks.*`、`identities.*`、`accounts.*` | [任务回归](../../apps/client/src/tasks/roleTasksController.test.ts)、[身份回归](../../apps/client/src/identities/identitiesController.test.ts)、[账号回归](../../apps/client/src/accounts/accountsController.test.ts)。**待真人，步骤 10** |
| 11 | 角色手机 → 外部会话、聊天信息/成员、旁听设置；角色详情 → 记忆 | 打开角色手机及相同内部页面；角色详情 → 记忆 | `PhoneWorkspace`、`RoleMemoryPage`；`phone.conversation.*`、`phone.member.profile.*`、`phone.listening.*`、`memory.provider`、`roles.memory.*` | [外部会话回归](../../apps/client/src/phone/phoneWorkspace.test.ts)、[后端隔离回归](../../tests/backend/desktop_bridge/test_phone_memory_requests.py)、[活动记忆服务回归](../../tests/backend/desktop_bridge/test_memory_reads.py)。**待真人，步骤 11** |
| 12 | 设置 → 手机连接 → 连接与设备 | 设置 → 连接与设备 | `remoteAccessController` 与同一进程 `RemoteAccessController`；`remote.status/configure/pairing.create/devices.revoke/check/operation` | [双端管理回归](../../apps/client/src/access/remoteAccessController.test.ts)、[实际监听/自断连回归](../../tests/backend/client_api/test_access_management.py)。**待真人，步骤 12** |
| 13 | 设置 → 插件、信任对话框、通用配置；保留原生插件扩展入口 | 设置 → 插件、同一宿主管理与通用 schema 配置 | `pluginCatalog/Trust/Package/ConfigController`；`plugins.catalog/enable/trust.confirm/operation`、`plugins.packages.*`、`plugin.config.read/patch/operation` | [插件管理回归](../../apps/client/src/plugins/PluginManagementPage.test.tsx)、[实际包事务回归](../../tests/backend/desktop_bridge/runtime/test_plugin_packages_public.py)、[配置权限/原子写回归](../../tests/backend/desktop_bridge/runtime/test_plugin_config_public.py)。**待真人，步骤 13** |
| 14 | 设置 → 关于、更新、重启、诊断导出；本机打开日志目录 | 设置 → 关于；操作目标明确为 Windows Shiori；诊断保存到手机 | `instanceController`、`diagnosticsController`；`instance.info/host.*`、`diagnostics.export/operation/release`，实际 Windows 主进程固定通道 | [原生主进程回归](../../apps/desktop/src/bridge/nativeHostSupervisor.test.ts)、[后端控制回归](../../tests/backend/client_api/test_native_host.py)、[报告与借用回归](../../tests/backend/client_api/test_diagnostics.py)。**待真人，步骤 14** |
| 15 | 源码/发行版都带手机页面；保留本机直接使用 | 域名打开完整页面；移动网络连接同一电脑后端 | 桌面 build → `apps/client/dist` → `client-web`；`ClientWebAssets`；原工作区和配置所有者 | 本轮 **打包边界 2 例 + 资源 HTTP 1 例通过**，详见下文。真实发行物安装、跨公网及数据原地延续仍 **待真人，步骤 15** |

## 真人操作与观察值

每项记录“通过 / 不通过 / 未测”、版本、时间和可复现步骤；遇到服务商未提供思考内容、没有可用渠道账号、没有对应任务等前提缺失时写“未测”，不要当通过。

1. **连接与授权。** Windows 正常打开；手机用新二维码配对。短暂断网再恢复，确认能重新读取原角色且不会自动重复发送。另用测试页面/版本模拟不匹配时，应明确显示“客户端协议不兼容”，不进入可写页面。撤销设备后旧页面不能继续读写，旧授权下的草稿与资源不串到重新配对的身份。
2. **角色与历史。** 两端打开同一角色；比较末条预览、时间和历史内容，向上加载较早消息，再切角色返回。另一个角色收到新主动消息时观察未读提示；选中后状态正确消除，不靠刷新复制消息。
3. **聊天完整性。** 手机发送一条文本，Windows 应看到同一条用户记录及回复。用能返回思考/工具事件的模型和已授权工具验证思考、参数增量、结果；停止生成时先出现取消中，再收敛为已取消/部分回复。失败重试不能多出重复用户行；发送后断线应保留“结果未知/确认结果”，只查原操作。引用和复制保留可见内容。
4. **附件与当前设备保存。** 发送一张图片和受策略允许的文本文件，包括只有附件而没有正文的发送；取消选择、上传失败、删除准备中的附件后，草稿不被迟到结果重新填入。Windows 保存后核对选定文件；手机检查浏览器下载列表和实际文件。浏览器显示“已请求下载”只证明交给下载管理器，不等于文件已落盘。
5. **角色生命周期。** 创建临时角色，修改资料、能力/运行参数及模型绑定；设置头像、背景、素材分类和情绪素材，另一端重新读取后应一致。预览角色卡后取消不创建角色；正式导入只创建一次；导出后实际打开文件检查。最后删除临时角色，核对账号清理提示和会话删除结果。
6. **设置与引导。** 在测试模型注册上创建、编辑、连接测试；保留已有凭据时页面不回填秘密，替换/清除必须明确选择。移除被角色引用的模型前显示引用关系。修改高级参数或实时显示回复后另一端读取同一后端值。看板娘、背景动效等 Windows 外观能力属于当前设备，手机页面没有对应控件时不当作远程配置丢失。空工作区的引导需单独测试，不清空真实工作区来触发。
7. **搜索与导航。** 搜索另一个角色内、当前未加载的旧消息，点击后定位并高亮正确目标；再测试引用和图片来源跳转。输入未保存的角色/账号/插件配置，切页、返回或关闭上层弹窗时应保留完整目的地与离开保护；确认离开只丢本地草稿，不重新执行未知远端操作。
8. **图片和状态。** 浏览完整历史中的较早图片/CG，保存并选一张转为角色素材；缺失或过期资源应明确不可用，不换成另一张图。角色没有插画时，情绪、状态和想法仍可读取。生成新 CG 依赖实际后端插件/工具，本项不表示手机能执行本地插件代码。
9. **上下文整理。** 核对上下文已知/未知、占用和忙碌状态；切换绑定模型后不得沿用旧模型统计。先留一段草稿，再使用手动整理和 `/compact`，确认不产生普通聊天用户行、草稿不丢失。整理期间断线后只读恢复状态，不能因重连重做整理。
10. **任务、身份和账号。** 有真实任务时查看并取消目标任务，运行代切换后旧任务引用不能取消新任务。创建/替换身份绑定码、完成绑定和解绑，旧码状态正确失效；身份解绑不等于设备撤销。账号仅显示所属角色，编辑响应规则后重读一致；删除/重新注册后旧账号详情不得覆盖新实例。
11. **外部会话和记忆。** 使用已有测试渠道账号打开外部会话，加载旧消息、引用、图片及成员头像；编辑会话备注和成员档案，再检查旁听开关、额度、记录和最近动态。切角色后不得读到前一角色的渠道数据。角色记忆页随实际活动 provider 显示时间线与文档；停用/切换 provider 后旧读取不能覆盖新结果。Windows 插件自己的界面、平台操作和贡献页不是手机 Web 宿主页面，本项不要求在浏览器执行它们。
12. **连接管理。** 两端读取同一端口、域名和设备状态；检查保存过的域名连通性。撤销其他设备与撤销当前手机分别测试。当前手机关闭远程访问或改变域名可能立即失去权限，此时不能靠断线推断成功，应回到 Windows 查看；更换域名后重新配对。监听失败时已保存配置与失败状态要如实显示，不能显示“已回滚”。
13. **插件管理。** 核对同 ID 冲突候选仍是独立行；启停、逐候选信任和通用配置指向同一插件。保留秘密/引用不回填原文，数组修改使用原版本并明确处理保护项。用测试 ZIP 预览、取消、重新预览并确认：只预览不执行代码；取消不删除别的申请者输入；已确认显示待完整应用重启。重启后端不能冒充应用包变更已生效。若禁用成功而卸载日志失败，应显示部分结果，原操作查询可确认“已禁用、未排队”，只允许用户新发起下一次操作。
14. **关于、目标和诊断。** 区分当前客户端、连接的后端和 Windows 应用版本；未知版本显示未知，开发模式不支持更新时如实显示。导出诊断并在发起端保存，重试保存复用同一报告；失去收集结果先查询原操作，重新收集需明确新动作。重启/安装前确认目标 Windows Shiori、实际活动摘要与中断批准；断线后的 accepted/unknown 不能写成已完成。安装必须针对用户确认的版本。重启、更新只在本轮真人许可的测试环境执行。
15. **真实发行物与公网。** 记录候选安装包/解压包校验值，检查其 `resources/runtime/_internal/client-web/index.html` 和 `assets`，启动后访问配对页及深层业务页面。关闭 Tunnel 时 Windows 仍能本机聊天；恢复接入后手机关闭 Wi-Fi、使用移动网络，确认连接相同角色和历史，并以一个已授权电脑工具验证回合在电脑后端执行。升级前后角色、会话、配置和记忆继续来自原工作区；真实文件与版本核对完成后才能填写通过。

## 协议与保留边界

正式业务类型来自 [`client_api/contracts`](../../apps/backend/client_api/contracts) 中的 Python DTO，经 [`gen_client_requests.py`](../../scripts/gen_client_requests.py) 生成五个消费产物：

- `apps/client/src/api/requests.generated.ts`：业务方法、请求及版本。
- `apps/client/src/api/responses.generated.ts`：业务结果、事件和共享资源形状。
- `apps/desktop/src/bridge/clientProtocol.generated.ts`：Windows 业务协议声明。
- `apps/desktop/src/bridge/clientResources.generated.ts`：主进程资源与受限私有请求形状。
- `apps/desktop/src/bridge/nativeProtocol.generated.ts`：主进程固定控制联合与解析器。

基准代码的业务 API 为 **7**，普通传输协议为 **1**，独立 native 固定通道协议为 **1**；这三个值不表示同一兼容维度。[Web 握手](../../apps/client/src/web/connection.ts) 和 [Windows 握手](../../apps/desktop/src/bridge/bridgeWebSocket.ts) 都明确拒绝不兼容业务版本。重连不自动重放未知写操作。

原 `RemoteProjection` / `client_api/projection.py` 已删除；[`RemoteGateway`](../../apps/backend/client_api/gateway.py) 先使用同一正式结果，再调用仍有实际用途的 [`RemoteMediaProjection`](../../apps/backend/client_api/media_projection.py) 转换指定资源位置。它不再维护一份聊天/角色业务字段白名单。[`protocolAdapter.ts`](../../apps/client/src/session/protocolAdapter.ts) 仍为已解码结果注册媒体并接入共享会话状态，也不是应删除的重复 DTO 层。

以下入口仍有实际消费者，验收不能要求一并删除：

- CLI `bridge --transport stdio` 仍由 `main.py` 进入 `serve_stdio`；Windows 常规连接使用 loopback WebSocket，进程管道仍承担启动和生命周期所有权。[主入口回归](../../tests/backend/test_main.py) 保留 stdout 协议与 EOF 关闭验证。
- Windows [`pluginBridgeClient`](../../apps/desktop/renderer/src/plugins/pluginBridgeClient.ts) 仍消费私有 `plugins.list` 的原生引导数据；[`pluginHostConfig`](../../apps/desktop/renderer/src/plugins/pluginHostConfig.ts) 保留 SDK `get/save/subscribe`，`save` 走同一后端锁内的私有 `plugin.config.patchLocal`。手机只使用公共安全配置投影。
- [`NativeHostSupervisor`](../../apps/desktop/src/bridge/nativeHostSupervisor.ts) 直接调用实际更新、后端重启、应用重启和固定诊断 owner。Python 与 Windows WebSocket 都在普通业务分发前截获独立 native 帧；普通 renderer/plugin IPC 和手机业务调用不能注册或伪造这个父进程。
- Windows 的自定义插件设置、background、surface、平台账号入口保留原生所有权；手机支持宿主管理和安全通用配置，不声称支持这些插件代码。Android 插件适配另行处理。

## 本轮发布边界证据

实际源码链路：[`apps/desktop/package.json`](../../apps/desktop/package.json) 的 `build` 构建主进程、preload、renderer 后构建 `shiori-client`；A510 的 `build:main` 先通过 `build:shared` 编译共享聊天预览文本，再构建主进程，继续输出原 `dist/main.js`。`package:win` 先 build，再 build:runtime，再打包。客户端 [Vite 配置](../../apps/client/vite.config.ts) 输出 `apps/client/dist`。[`build-runtime.mjs`](../../apps/desktop/scripts/build-runtime.mjs) 缺客户端 `index.html` 时立即拒绝；[`runtime-pyinstaller.mjs`](../../apps/desktop/scripts/runtime-pyinstaller.mjs) 把完整 dist 作为 `client-web` 加入 runtime。[`verify-packaged.mjs`](../../apps/desktop/scripts/verify-packaged.mjs) 的 afterPack 校验要求打包后的 index 和 assets 目录存在。

[`ClientWebAssets`](../../apps/backend/client_api/web_assets.py) 在源码态读取 `apps/client/dist`，在冻结运行时读取资源根下 `client-web`；只允许 index/配对页及指定 assets 类型，不向浏览器提供桌面文件、源码映射或工作区路径。

A510 审计工作区基于上述 A59 squash，2026-12-04 实际执行：

```powershell
node --test --test-name-pattern='real host argument builder|verifyPackagedDesktop accepts' apps/desktop/scripts/runtime-pyinstaller.test.mjs apps/desktop/scripts/verify-packaged.test.mjs
$env:PYTHONPATH = Join-Path (Get-Location) 'apps/backend'
.venv/Scripts/pytest.exe tests/backend/client_api/test_access.py::test_public_build_is_required_and_only_public_files_are_served -q
```

结果：Node **2 passed**，Python **1 passed**。参数构造测试证明实际打包构造器保留 SDK 运行模块，但没有直接断言 `client-web` 的 add-data 参数；该参数来自本轮源码核对。布局测试使用临时 fixture，验证缺少客户端 index 会失败；HTTP 测试验证缺构建拒绝、公共资源可读、源码映射/越界路径不可读。

同日，根协调者在 **A510 集成工作区**实际运行 `pnpm run build:desktop`，shared/main/preload/renderer/client 全链构建成功，退出码为 0；renderer 处理 6487 个模块，client 处理 5945 个模块。Vite 提示部分 chunk 较大；该提示不等同于构建失败。此构建由根协调者执行，不是上述审计工作区的测试运行。

这些检查和源码构建**没有生成或安装真实 Windows 发行物**，也没有在本轮打开真实手机、调用模型、修改用户配置、安装插件或重启用户实例。记录该构建时 A510 尚未提交并运行最终 CI；最终提交的 CI、安装包检查和上述真人结果须继续补录，不能从源码构建或这三个测试推断完成。
