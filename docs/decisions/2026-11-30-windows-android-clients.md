# Windows 本地后端、Android 接入与后续服务器部署

现行状态（2026-12-04）：A5.1–A5.9 已合并，最新基线为 `11be84ab`；A5.10 清理、文档与真人验收正在收尾，完整真人验收待完成。当前实现与保留边界见[阶段 A 收尾决定](2026-12-04-stage-a-completion.md)，操作证据见[验收矩阵](../_handbook/stage-a-acceptance.md)。本文下方保留规划和早期验收记录；其中“只共享聊天”、旧接口与旧源码位置已被[统一业务方案](2026-12-01-unified-client-business-api.md)及现行实现替代，不应作为当前限制。Android B、服务器/WSL C 的阶段分工继续有效。

## 历史状态与规划记录

状态：2026-12-01 A1–A4 基础及验收修复 #1069 已合并；维护者已授权 #1070 的完整阶段 A 重构，按 #1071–#1080 顺序实施。当前范围以[统一客户端业务接口与完整宿主功能](2026-12-01-unified-client-business-api.md)为准：全部非插件业务能力进入共享层，mobile UX 在 B 阶段 #1082 单独设计，正式 Android 工程仍在 B，服务器/WSL 仍在 C。以下保留原三阶段拆分的依据；旧的“只共享主聊天”限制不再适用于新的 A5。

阶段 A 详细评审修订：维护者明确手机连接电脑后端时可以使用电脑工具，并选择正式 Cloudflare Tunnel 作为首版远程接入方案。正式域名与入口已在 A2 配置；本轮 Android 已验证配对、角色历史、文字回复和 thinking，其他联合验收继续跟踪。A1 只提供本机可信连接，公网接入由 A2 提供；平台插件分工不构成手机调用电脑工具的禁令。

源码基线：`eaed6b1fbd4addaaeaa0a72bff7385c801e7368d`。本文记录目标，不表示能力已经实现。

## 已确认的范围与顺序

1. 先改造现有仓库，让运行在 Windows 上的本地后端能够服务电脑和 Android，手机既可在局域网连接，也可通过互联网远程连接。保留现有 Windows 原生后端与本地使用方式。
2. 再接入 Android Kotlin/WebView 客户端，跑通手机在家中 Wi-Fi、移动网络及其他外部网络连接本机的聊天、角色、图片/CG 与恢复链路。
3. 服务器部署放到第三阶段。届时再评估 Linux 服务端、本机 WSL2、工作区迁移和是否停止维护 Windows 原生后端。

客户端只有 Windows 与 Android，继续同仓维护。Windows 与 Android 插件各自实现、各自发布，不要求跨平台插件兼容。角色、记忆、会话、模型和 CG 仍由连接的后端实例管理；客户端设备能力在对应设备执行。

第一、二阶段不以 WSL2、Docker、Linux 发行物、Windows 插件的远程执行改造为前置条件。不增加多租户、跨实例自动同步、离线双主写入或 iOS/macOS 客户端。

“手机远程访问电脑上的后端”属于第一、二阶段；“把后端进程和权威数据部署到服务器”属于第三阶段。两者不能混为一个排期。远程接入所需的 HTTPS、隧道/反向代理和鉴权不得推迟到第三阶段。

## 三个阶段的交付边界

| 阶段 | 用户能做什么 | 明确完成条件 |
| --- | --- | --- |
| A：本机支持远程接入 | Windows 仍正常使用；显式开启手机连接后，手机浏览器能从局域网和外网访问共享聊天页面 | 外网两端使用同一角色、会话和 CG；未配对设备不能访问；断开手机不影响电脑和后端 |
| B：Android 客户端 | Android App 从家中 Wi-Fi、移动网络或其他外部网络连接这台 Windows 电脑 | 真机外网聊天、附件、通知及网络切换恢复通过；Windows 插件不在 Android 加载 |
| C：服务器与部署统一 | 后端可独立运行在服务器；客户端连接远程实例；按届时确认的范围支持本机 WSL2 | 真实 Linux 部署、Windows 设备执行与数据迁移分别验收，不以本机测试代替 |

本机模式下电脑必须保持运行、后端必须在线。前两阶段保持现有托盘/退出行为：关闭窗口是否隐藏到托盘沿用现状；完全退出拥有后端进程的桌面应用会停止本机服务，Android 随之离线。不能将手机连接能力宣传为电脑关机后仍可使用。

## 规划基线源码给出的边界

| 已核实事实 | 对方案的影响 |
| --- | --- |
| `desktop_bridge/server.py` 在连接结束时关闭 service；dispatcher 的写入锁属于单个实例 | 先分离 runtime、共享业务服务与连接生命周期；不能每接一个手机就再建一份 Agent 或写入锁 |
| `settingsRuntime.ts` 已读取后端的 TOML/generation；`settings.ts` 仍依赖本机 configPath | 保留已有配置事务；前两阶段先让 Android 消费必要的业务接口，不复制本机配置文件读取方式 |
| `session/store/messages.py` 已有单调 seq、消息 ID 与分页；会话支持撤销，CG 会更新旧消息 | 复用已有存储；重连除补新消息外，还要覆盖旧消息更新、删除和分页缓存失效 |
| `PluginUiResources` 按本机插件目录和内容快照授权代码 | 前两阶段保留 Windows 加载链，不将其文件路径或执行入口暴露给 Android |
| 插件通信 handler 以 `(plugin_id, name)` 为键；renderer 标识当前是进程内协作信息 | Android 引入独立的连接/平台身份；不能把任意网络 payload 中的 plugin/renderer 标识当作权限 |
| `screen_perception` 直接使用 ImageGrab；部分语音 provider 打包为 Windows 环境 | 前两阶段仍在 Windows 本机执行；第三阶段移动后端前必须清点和迁移真实 I/O |

对应源码见文末。现有 `desktop_bridge/service.py` 超过 600 行，可能值得拆；本次仅沿共享服务与连接所有权拆必要职责，不附带全仓重构。

## 建议的技术结构

### 同一核心，逐步统一网络协议

后端继续使用 `apps/backend/` 的 owning services。新增 `client_api/` 负责网络入口、连接鉴权、客户端数据投影和媒体访问；不复制角色/会话业务，不整目录重命名 `desktop_bridge`。

比较了两种路线：长期保留本地 stdio 加远程网络，或本地和手机使用同一 HTTP/WebSocket 协议。建议以后一种为目标，避免媒体、取消和恢复语义分叉；迁移过程中允许旧 stdio 作为薄适配调用同一服务，Windows 网络链路验收后再退出旧业务传输。父子进程就绪与停止仍可使用私有管道。

第一阶段的后端仍运行在现有 Windows 本机，不顺带做 Windows 的远程服务器选择页。默认仅回环访问；用户显式开启手机连接后，配置局域网或互联网可达入口并进行配对。手机客户端只持有实例地址，不将“同一 Wi-Fi”作为连接条件。

首版远程接入采用正式 Cloudflare Tunnel，由 Windows 上的 cloudflared 连接 Cloudflare，再将所选子域名路由到本机回环服务，无需家宽拥有公网 IP。外部入口承载页面、API、媒体和实时连接，同源 HTTPS/WSS；代理转发和流式响应也属于 A2 的验收。Shiori 的业务协议保持标准 HTTPS/WSS，不把聊天业务绑定到供应商 API，也不自建穿透/中继平台。Agent 和权威数据仍由 Windows 本机实例拥有。

通过隧道转发回环服务时不需要顺带向整个 LAN 开放原始端口。直接 LAN 访问与互联网入口分别显式配置；非回环接入必须有传输保护和设备认证。服务端只信任明确配置的入口 origin/代理，检查 WebSocket origin 与会话凭据，不能任意信任请求自报的转发头或因为来自内网就跳过鉴权。

Windows 安装包中的 `.venv`/原生 runtime 启动方式在前两阶段继续有效。同一工作区只允许一个持久化 runtime；电脑与手机共享这一个实例。Windows 原生后端的退休和 WSL2 必需条件均未确认。

### A2 接入方案：正式 Cloudflare Tunnel

维护者已选择正式 Cloudflare Tunnel，并已有域名。建议使用该域名的独立子域名作为 Shiori 地址；具体域名与子域名尚未指定。手机通过公网 HTTPS 地址访问，电脑上的 cloudflared 将流量转发至 Shiori 的回环服务。

域名可以在其他注册商购买并继续在那里续费，不要求转移注册商。常规免费方案需要将根域名作为完整 DNS zone 接入 Cloudflare，并在原注册商处把权威 nameserver 改为 Cloudflare 分配的值；若原本已使用 Cloudflare DNS，则无需重复迁移。切换前需核对并保留现有网站、子域名及邮箱记录，不能只迁移新建的 Shiori 记录。保留原权威 DNS、仅通过 CNAME 部分接入的官方方案需要 Business 或 Enterprise，不能当作免费路径。

职责分工：域名和 Cloudflare Tunnel 提供外部路由及传输入口；Shiori 负责设备配对、凭据、撤销、角色与工具权限。手机持有 Shiori 设备凭据，不持有 Cloudflare 管理或 tunnel token；手机发起的角色回合仍可在已有权限内使用电脑工具。

首版提供可复现的 Cloudflare 配置指引、实例地址配置、连接检测和 Shiori 设备扫码配对。隧道自动安装、登录及托管体验另行细化，不作为已确定的首版交付承诺；不把为所有用户运营统一域名/隧道平台纳入 A2。

比较过的选项如下；首版只要求 Cloudflare 路径通过真实网络验收，其他入口可继续使用同一 HTTPS/WSS 协议。

| 方式 | 首次配置与手机使用 | 已核对的限制 |
| --- | --- | --- |
| Tailscale 私网 + Serve | Windows/Android 各安装并加入同一 tailnet，手机访问私网 HTTPS 地址 | 手机需额外客户端及 VPN 配置；Serve 只向 tailnet 提供服务 |
| Tailscale Funnel | Windows 安装登录 Tailscale，开启 Funnel 后获得 HTTPS 地址；手机无需安装 Tailscale | 官方仍标为 beta；使用 tailnet 的 ts.net 域名，存在不可配置的带宽限制 |
| Cloudflare 正式 Tunnel（已选） | 配置 Cloudflare 账号、已有域名及电脑上的 cloudflared；手机直接打开 HTTPS 地址 | 无需在 Cloudflare 买域名；常规免费方案需接入 Cloudflare DNS；不等同于临时 Quick Tunnel |

Cloudflare Quick Tunnel 官方限定为开发测试，地址随创建变化且不支持 SSE，不作为首版正式入口。以上仅核对了官方文档，尚未在目标移动网络验证延迟、WebSocket、CG 上传下载或通知流；选择供应商不代表这些行为已经通过验收。

### UI 与代码位置

| 位置 | 职责 |
| --- | --- |
| `apps/backend/client_api/`（新增） | HTTP/WS、设备会话、访问控制、媒体和客户端快照；调用现有 owning services |
| `apps/client/`（新增） | 主聊天、角色选择、消息/CG 展示、必要设置与响应式布局；不引用 Electron、`window.miraDesktop` 或 Android 原生对象 |
| `apps/desktop/` | Windows 启动器、窗口/托盘、文件选择、录放音与 Windows 插件宿主；消费共享 UI |
| `apps/android/`（阶段 B 新增） | Kotlin/WebView、实例地址、登录状态、系统权限、通知和 Android 插件原生组件 |
| `plugins/<id>/` | 插件私有后端、平台 UI 和执行组件；Windows/Android 插件使用各自 ID、版本和发布物 |

共享的是宿主主聊天，不要求把全部桌面设置、Story 页面、桌宠或插件面板变成共享组件。Windows 主页面继续随安装包构建；Android 加载所选实例提供的 Web build。平台能力经窄接口装配，远程页面不能取得整个 `miraDesktop`。

必要的纯数据契约从现有声明中抽取并复用，避免复制本地类型或新建第二套插件 SDK。客户端协议版本与插件 SDK 版本分别检查；不支持时明确提示，不静默换实例。具体 DTO 归属在 A1 落地前固定。

### 身份、状态与错误

最小协议形状如下，仅表达所有权，不冻结最终字段命名：

```ts
type ClientSession = {
  instanceId: string;
  deviceId: string;
  platform: "windows" | "android";
  connectionId: string;
};
type AssetRef = { id: string; mimeType: string; name?: string };

// client 身份由配对凭据和服务端登记派生，不接受 payload 自报权限。
await client.invoke("chat.send", { roleId, text, assets, operationId });
await client.followSession({ sessionKey, knownRevision });
await client.disconnect(); // 仅关闭此连接，不等于关闭 runtime 或取消聊天。
```

- 后端拥有角色、记忆、会话、模型凭据、业务任务及权威媒体。客户端拥有连接配置、凭据、草稿、缓存和通知消费进度，至少按 instanceId 分区。
- 连接状态为 disconnected → connecting → authenticating → syncing → ready；失败显示未授权、不兼容或不可达。第一版不加入离线自动发送队列；未确认发送的文字保留为草稿。
- 接纳后的聊天归业务服务；连接退出不取消它。取消必须是明确业务请求。稳定 operationId 的接纳记录与用户消息提交保持一致，响应丢失后查询/重试不会再启动一轮模型与工具。
- 使用现有 seq、消息 ID、分页和 thread 投影。Android 与 Windows 进入同一主聊天投影，来源设备只作为元数据；不能因手机是新入口就创建第二份角色主会话，也不能把外部渠道历史全部混入主聊天。
- 重连重建当前会话快照并使历史页缓存失效；在线更新使用会话 revision/失效事件，覆盖撤销删除和 CG 回写。快照与订阅按水位衔接，避免同步空窗；token 流无需永久重放。
- 设备身份、连接租约与平台可用性在第一阶段建立，过期设备不视为在线。消息持久化、界面收到事件、系统通知成功和用户已读是不同状态。

### 媒体与平台插件

Android 只使用受授权的 assetId/下载地址，不能读取 `C:\...`、`shiori-asset://` 或 Windows 插件目录。文件先上传并确认成功，再引用到消息；CG/语音采用同一资源边界。保留历史媒体，由 owning module 解析现有路径，无需在第一阶段搬迁整个工作区。

Windows 插件的 UI/background/surface 和本机执行入口继续由 Windows 宿主加载，Android 不加载这些桌面界面或伪装成 Windows renderer。但同一主人已配对的手机可以通过同一角色/Agent 调用电脑后端已启用的工具，包括截图、文件及电脑操作；沿用角色已有工具配置与执行权限，不因输入来自 Android 就一律禁用 Windows 工具。

工具可用性按实际执行位置、角色配置和已有权限判断；第一、二阶段电脑工具仍作用于这台 Windows 电脑。需要 Windows background/surface 的请求仍定向现有 Windows 宿主，结果回到同一会话，不要求 Android 实现对应桌面接口。手机身份认证不等于允许伪造 renderer/owner 直接调用任意本机 IPC；请求必须经过现有 Agent/工具及权限边界。撤销手机凭据后不再接纳它的新请求。

记忆、模型、CG 等已有后端能力仍可服务两端；这不要求把 Windows 插件包原样搬到 Android。Android 原生插件第一版随 APK 的独立模块交付，启停与权限可独立管理；不预先实现动态 DEX 下载或通用手机脚本引擎。

遵守 [插件代码归属](2026-11-11-plugin-code-sharing.md)：独立插件不为去重共建业务公共包；主子插件的共享实现仍归主插件。若平台声明或接口改变既有 Key/Protocol 必需契约，按 [SDK 版本规则](2026-11-05-sdk-version-policy.md) 提升兼容线并同步 pins、manifest 与生成文档；“不做跨平台兼容”不等于可以用 patch 偷改公共契约。

## 可独立验收的任务拆分

### 阶段 A：先让手机浏览器从局域网和外网连上本机

**A1 — 本地后端支持多个客户端，Windows 原有使用不退化。** 依赖：无。

分离进程、业务服务、连接与写入调度所有权；增加同一实例的网络入口；Windows 本地路径逐步切换到统一协议，旧 stdio 只作迁移适配。

验收：原工作区角色/历史可打开；两个连接同时使用同一业务服务；任一连接断开不关闭其他连接或已接受回合；设置写入仍遵守同一事务/串行策略；正常退出无孤儿进程。此票不做外部入口开放、Android 工程或工作区迁移，外部接入由 A2 交付。

本分支的 A1 实现：进程拥有一份 `DesktopBridgeServer`、业务服务和调度器；每个连接只拥有 reader/writer，聊天事件使用服务广播。`client_api.server` 提供随机 loopback 端口和每次启动的私有凭据，拒绝网页 Origin；Windows 默认经同一 WebSocket 协议访问。stdout 只交付私有启动信息，stdin EOF 控制进程退出。旧 CLI stdio 入口作为同一服务的薄适配保留。工作区使用操作系统文件锁阻止双 runtime 写入。socket 重连不会重启后端或自动重放未决请求；完整发送去重和会话恢复仍归 A4。

插件通信上下文也归创建它的连接：按成功 `open` 返回的 generation 和 owner 精确登记、断线回收；迟到的 `open` 完成后立即回收。其他连接的上下文和整个 registry 保持有效，避免桌面后台重连时因旧 handler 残留而无法注册。

**A2 — 手机可从外网配对连接本机并使用电脑后端工具。** 依赖：A1。

增加手机接入开关、实例地址、正式 Cloudflare Tunnel 的 HTTPS 入口配置、单主人设备配对/撤销与平台登记；区分 Windows 本地可信启动和手机接入；为 Android 开放明确的角色/聊天/媒体接口，并让手机发起的角色回合沿用电脑后端的工具配置与权限。关闭手机接入时停止外部接入授权，不影响 Windows 本地使用。

验收：默认没有外部访问能力；手机关闭家中 Wi-Fi、改用移动网络后仍能通过自有域名的 Cloudflare Tunnel 入口完成配对和授权 API 调用；无需家宽公网 IP 的路径实际可用；HTTPS/WSS、流式响应、会话 Cookie 和代理 origin 校验正常；已配对手机发起的角色回合能在原有权限内使用电脑工具，截图/电脑操作确实作用于 Windows 本机且结果回到同一会话；Android 不加载 Windows 插件 UI；未配对或已撤销设备不能读取历史或发起工具请求；伪造 platform/device/renderer 不能绕过 Agent/工具和本机 IPC 的权限边界；Windows 插件原链路正常。隧道故障不影响电脑本地使用；不以“内网”代替认证，不顺手开放整套本机管理 RPC。

**A3 — 手机浏览器能使用共享主聊天并收发媒体。** 依赖：A2。

提取 `apps/client`，Windows 消费同一宿主聊天源码；本机后端提供手机 Web build、媒体上传下载和资源引用。首屏范围为连接、角色选择、主聊天、历史分页、图片/CG 与必要错误状态。

验收：真实手机浏览器在移动网络下可选择角色、发送文字/图片、阅读同一段历史与 CG，资源地址不能指向 localhost 或家中私有 IP；旧历史图片可读取；上传失败不提前发送；窄屏键盘、滚动和点击区域可用；无 Electron 对象时主聊天可工作。Windows 的角色切换、取消、草稿和图片查看不退化。不做全部插件页面的跨平台移植。

**A4 — 电脑与手机的会话在断线和修改后保持一致。** 依赖：A2；最终 UI 验收依赖 A3。

补齐持久接纳去重、快照/订阅水位、revision 与缓存失效、任务状态查询、设备在线过期。

验收：发送已接纳但响应丢失后重试不重复消息/回合；断线期间新增消息、撤销历史、CG 更新均能恢复；手机 Wi-Fi/移动网络切换、隧道重连后恢复同一实例；外部渠道投影不串入；电脑与手机同时查看一致；手机断线不取消电脑任务。复用现有消息数据库，不永久存储每个 token，也不做离线双向合并。

**阶段 A 出口：Android 手机浏览器已经能从外网稳定连接 Windows 本机后端。** 只有局域网通过不算本阶段完成。在此之前不创建 Android 原生插件框架，也不做 Linux/WSL 发布物。

### 阶段 B：Android App 渐进接入

**B1 — Android 壳接入已验证的本机服务。** 依赖：A3、A4。

新增 `apps/android`，实现地址选择、配对状态、同源 WebView、系统返回/外链、文件选择/下载和连接错误恢复。主聊天复用阶段 A 页面。

验收：Android 真机使用移动网络或异地 Wi-Fi，与 Windows 同时聊天、读历史、看 CG、上传附件；App 重建、Wi-Fi/移动网络切换及隧道重连后恢复同一实例；切地址不串凭据与缓存；外部网页不能使用原生能力；Windows 插件不加载。电脑停止后明确离线，不在手机偷偷启动另一套 Agent。

**B2 — 手机可靠消费已提交消息通知。** 依赖：B1。

增加通知 feed、每会话消费游标、已读水位和通知点击定位；原生负责 Android 权限、后台连接、恢复和状态显示。建议先以原生前台服务直连通知流验收；具体后台策略在此票细化，不作为聊天接入前置。

验收：首次连接建立基线，不把全部旧历史作为新通知；先提交通知再保存游标；外网后台连接、代理/隧道中断、断网与进程重建后可补读；另一设备已读后提醒可撤销；点击定位正确实例/角色/会话；权限拒绝与强停状态真实可见。记录真实设备和省电场景的限制，不承诺始终即时送达或严格 exactly-once。

**B3 — 接入第一个 Android 专用插件。** 依赖：B1；具体能力需在本票开工前选定。

只围绕一个实际手机需求定义最小原生执行接口、权限和生命周期，插件代码归自己的目录。候选能力可为语音输入；未选定前不把它当成已批准范围，不预造所有手机工具。

验收：一个真实的“后端请求 → 已授权手机执行 → 结果回传”闭环；权限撤销、断线、停用和旧连接迟到回复正确；Windows 插件不参与 Android 兼容。B3 不阻塞 B1/B2 的发布，也不因能力尚未选定阻塞后续服务器设计。

**阶段 B 出口：Android App 可从外网使用现有 Windows 本机上的 Shiori。** Linux 与 WSL2 不属于这个出口的验收条件。

### 阶段 C：再推进服务器与 Linux/WSL2

以下已建立规划预留票，需依据前两阶段实际代码细化后再实施，不能把预留边界当作充分确定的实现规格。

**C1 — Windows 设备能力不再依赖后端与电脑同机。** 依赖：A1–A4；按整体顺序在 Android 主链完成后推进。

按真实 I/O 清点并逐个迁移截图、电脑操作、桌宠/录放音及托管语音 provider。插件控制逻辑留连接实例，原生动作留 Windows 插件组件；不运行第二份完整 Agent。加入按设备/连接/激活隔离的请求与回包、代码快照分发及设备侧信任。

验收：同插件多个设备注册不冲突；请求只到指定设备；截图来自 Windows 而非后端机器；超时副作用不自动重放；停用/断线撤销授权，迟到回复不能进入新激活。Linux 不兼容或尚未迁移的插件明确列出，不承诺透明远程兼容全部旧包。

**C2 — 独立 Linux 服务器部署与客户端远程连接。** 依赖：C1、B1/B2 主链。

选择实际 Linux 发行物和进程托管方式，复用前两阶段已经验证的网络协议、HTTPS 接入与设备鉴权；Windows 增加远程实例连接；核对平台依赖、资源地址、凭据、持久目录、升级备份恢复及客户端/服务端版本检查。本票新增的是后端部署位置，不能把 A/B 所需的互联网接入拖到此票。

验收：同版本 Windows/Android 连接真实服务器完成聊天/CG/已迁移插件链路；退出客户端不停止服务器任务；服务重启后数据保持；服务端包不依赖 Windows 专属导入与 exe。这里不增加 Linux 桌面客户端。

**C3 — 评估并实施本机 WSL2 与旧数据迁移。** 依赖：C1、C2；需先确认是否将 WSL2 设为本地必需、是否停止维护 Windows 原生后端。

若选择统一 Linux：Windows 启动器管理明确的 WSL 发行版/用户及 Linux runtime；Windows 设备组件继续原生运行；工作区迁入 Linux 文件系统。迁移必须先停源写入、备份、校验消息/角色/媒体/插件私有数据，再切换，不能全局替换路径或复制 Windows 虚拟环境冒充 Linux 安装。

验收：WSL 初装/升级/重启与失败恢复；旧工作区迁移中断可重试；源目录保留、禁止双写；有新数据后的回退不能直接切回旧快照；停止 Shiori 不停止用户其他 WSL 服务。发行物不因退休 Windows Agent 后端而误删仍需要的 Windows 设备/语音 runtime。

## 依赖与发布门槛

总跟踪：[Windows 本机远程接入与 Android 客户端 #1049](https://github.com/YinFengWindy/Shiori-Agent/issues/1049)。

| 任务 | Issue | 依赖 | 当前状态 |
| --- | --- | --- | --- |
| A1 多客户端本地后端 | [#1050](https://github.com/YinFengWindy/Shiori-Agent/issues/1050) | 无 | 已合并 PR #1060；本机多连接、真实 Electron 和进程关闭验收通过 |
| A2 外网配对连接 | [#1051](https://github.com/YinFengWindy/Shiori-Agent/issues/1051) | A1 | 已合并 #1061，正式 Tunnel 与浏览器配对/WSS 已验证；真实手机联合验收待 A3/A4 |
| A3 共享聊天与媒体 | [#1052](https://github.com/YinFengWindy/Shiori-Agent/issues/1052) | A2 基础已满足 | 已确认共享前端并开始实施；子项 #1062–#1064 |
| A4 一致性与恢复 | [#1053](https://github.com/YinFengWindy/Shiori-Agent/issues/1053) | A2 基础已满足 | 与 A3 并行实施；子项 #1065–#1066，联合 UI 验收依赖 A3 |
| B1 Android 壳 | [#1054](https://github.com/YinFengWindy/Shiori-Agent/issues/1054) | A3、A4 | 未实施 |
| B2 通知与后台恢复 | [#1055](https://github.com/YinFengWindy/Shiori-Agent/issues/1055) | B1 | 未实施 |
| B3 首个 Android 插件 | [#1056](https://github.com/YinFengWindy/Shiori-Agent/issues/1056) | B1 | 待选定具体能力，不阻塞 B2/C |
| C1 Windows 设备执行解耦 | [#1057](https://github.com/YinFengWindy/Shiori-Agent/issues/1057) | B2（阶段顺序） | 第三阶段预留，届时细化 |
| C2 Linux 服务端部署 | [#1058](https://github.com/YinFengWindy/Shiori-Agent/issues/1058) | C1 | 第三阶段预留，届时细化 |
| C3 WSL2 与数据迁移 | [#1059](https://github.com/YinFengWindy/Shiori-Agent/issues/1059) | C2 | 待 WSL2/原生后端产品决定 |

```mermaid
flowchart LR
  A1 --> A2
  A2 --> A3
  A2 --> A4
  A3 --> B1
  A4 --> B1
  B1 --> B2
  B1 --> B3
  B2 --> C1
  C1 --> C2
  C2 --> C3
```

A3/A4 可并行，但必须联合验收后才进入 B1。B3 的具体插件选择独立，不阻塞服务器阶段。每票允许多个窄 PR；不能因为代码合并就宣称手机、安装包或服务器验收完成。

2026-12-01 已确认 [共享前端方案](2026-12-01-shared-client-ui.md) 并授权 A3/A4 实施。#1051 保留真实手机待验项，但不再以关闭它作为 A3/A4 实现前置，避免手机入口与验收互相阻塞。页面体验以真人验收为主，不为覆盖率或组件数量新增测试；自动回归聚焦持久化、授权隔离、去重与恢复。

全部阶段已建 Issue，第一批推进 A1–A4；B1/B2 保留明确依赖，B3 与 C 阶段在到达前细化。没有依赖闭环完成时，不提前把实验网络入口或新部署模式设成用户默认。

## 验证、既有 Issue 与后续确认

方案与 Issue 已发布；A1 已通过实际本机 socket、受控聊天与持久化、进程退出以及真实 Electron 角色/历史显示的定向验证，并经 CI 和独立复查后合并。这不等同于安装包安装/升级验收，也不证明 A2 的真实外网能力。A2 的配置步骤见 [手机接入手册](../_handbook/mobile-access.md)。每票运行受影响测试及直接调用者，保留 CI；不自动执行完整本地仓库测试。

- A1/A2：bridge dispatcher/runtime 与连接清理、鉴权、手机调用电脑工具及执行位置的真实装配测试；真实外网 HTTPS/WSS 入口、隧道/代理、配对撤销与伪造 renderer 拒绝验收。
- A3/A4：session/presenter/undo/媒体、请求接纳、renderer 分页和重连的定向测试；移动网络下的手机浏览器与 Windows 联合观察，覆盖代理中断和网络切换。
- B1/B2/B3：Android 构建、权限和连接的定向测试；真机外网后台/网络恢复/通知及具体插件动作，分别记录模拟与真实 provider 结果。
- C 阶段：Windows 设备执行、Linux 部署、WSL 生命周期和旧工作区迁移分别取证，不以 Python 单测或 HTTP 200 代替安装验收。

发布前对目标仓库的 open/closed Issue 做了相关关键词与标题检索，未找到直接覆盖 Android 客户端或本机服务化的专项任务。检索到的 #994 是 MCP 远程服务器接入、#10 是聊天渠道入口，均已关闭，与本方案不是同一行为；#647 路线图也不直接覆盖本任务。本次新建 #1049–#1059，未改写这些已有 Issue。检索不是穷尽所有历史语义的证明。

插件四层重构总票 #898 当前已关闭；历史“重构期间冻结”不当作永久阻塞，但现行 SDK 版本、内核预算和插件 owner 规则继续遵守。计划发布不代表实现已经完成；本文件也不代替各票的行为验收及后续 PR 的合并授权。

A2 已选正式 Cloudflare Tunnel，首版交付配置指引、地址/连接检查和设备配对，实际配置前核实域名/DNS 状态，交付无需家宽公网 IP 的可复现接入方案；不能把它留到第三阶段。后期才需要确认：B3 的首个手机插件；C2 的具体服务器发行与部署方式；C3 是否 WSL2 必需及原生后端退休。这些不阻塞当前 A 阶段推进。

## 依据

- [后端启动入口](../../apps/backend/main.py)、[桥接连接生命周期](../../apps/backend/desktop_bridge/server.py)、[共享 runtime](../../apps/backend/bootstrap/app.py)、[请求调度](../../apps/backend/desktop_bridge/request_dispatcher.py)。
- [消息存储](../../apps/backend/session/store/messages.py)、[主聊天投影与分页](../../apps/backend/desktop_bridge/session_presenter.py)、[历史撤销](../../apps/backend/session/manager/undo.py)。
- [本地启动路径](../../apps/desktop/src/runtimePaths.ts)、[在线设置快照（规划基线）](https://github.com/YinFengWindy/Shiori-Agent/blob/eaed6b1fbd4addaaeaa0a72bff7385c801e7368d/apps/desktop/src/settingsRuntime.ts)、[本地设置边界（规划基线）](https://github.com/YinFengWindy/Shiori-Agent/blob/eaed6b1fbd4addaaeaa0a72bff7385c801e7368d/apps/desktop/src/settings.ts)。后两份文件已由结构化设置实现替代，链接固定到本文原始源码基线以保留当时证据。
- [Windows 插件资源准入](../../apps/desktop/src/plugins/uiResources.ts)、[插件通信](../../apps/backend/desktop_bridge/plugin_rpc/communication.py)、[现有屏幕采集](../../plugins/screen_perception/backend/capture.py)。
- [SenseVoice Windows 托管环境](../../plugins/sensevoice_asr/README.md)、[GPT-SoVITS Windows 托管环境](../../plugins/gpt_sovits_tts/README.md)。
- [Akashic Android 架构决策](https://github.com/kachofugetsu09/akashic-agent/blob/2a95a53e9f7f13ebaa5f5d4c8847896589768aa3/docs/decisions/0076-android-shell-retires-legacy-mobile-stack.md)、[Android WebView 实现](https://github.com/kachofugetsu09/akashic-android-shell/blob/7cac26c021fec89b7c7d893cb904531018b7c69a/app/src/main/java/com/akashic/shell/RemoteWeb.kt)：借鉴共享页面、单实例数据与独立设备能力，不照搬其全部部署系统。
- 第一阶段已选远程入口：[Cloudflare Tunnel 原理](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)。由本机主动建立出站隧道，无需家宽公网 IP；选型已确认，账户配置和实际入口验收尚未执行。
- A2 候选的官方资料：[Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)、[Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel)、[Cloudflare 正式 Tunnel](https://developers.cloudflare.com/tunnel/get-started/)、[Quick Tunnel 限制](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)。2026-11-30 核对；实际网络表现待验收。
- 2026-11-30 核对域名要求：[接入其他提供商购买的域名](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/)、[修改权威 nameserver](https://developers.cloudflare.com/dns/nameservers/update-nameservers/)、[CNAME 部分接入与套餐限制](https://developers.cloudflare.com/dns/zone-setups/partial-setup/)。域名注册商与权威 DNS 可以不同；无需为 Tunnel 转移注册商。
- 第三阶段参考：[Microsoft WSL 安装](https://learn.microsoft.com/en-us/windows/wsl/install)、[网络](https://learn.microsoft.com/en-us/windows/wsl/networking)、[文件系统](https://learn.microsoft.com/en-us/windows/wsl/filesystems)。WSL2 默认 NAT 下 Windows 可通过 localhost 访问 Linux 服务，手机 LAN 访问需另外处理；首次安装可能需管理员权限和重启，Linux 工作数据建议放 Linux 文件系统。这些事实不构成现在改造 WSL 的授权。
