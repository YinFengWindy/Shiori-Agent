# 手机接入独立于桌面可信连接

现行状态（2026-12-04）：A5.1–A5.9 已合并至 `11be84ab`。下方是 A2 当时的边界和证据：独立本机/手机认证、同一后端实例、严格代理/Origin 与私有插件隔离继续保留；“只开放聊天”“remote.* 仅本机”和第二份业务投影已被正式共享契约及两端管理页面替代。当前范围见[阶段 A 收尾决定](2026-12-04-stage-a-completion.md)与[手机接入手册](../_handbook/mobile-access.md)；完整真人验收仍待按[验收矩阵](../_handbook/stage-a-acceptance.md)完成。保留下方历史状态不表示旧票据今天仍处于相同状态。

## A2 历史决策

状态：A2 的实现决策，属于 [#1051](https://github.com/YinFengWindy/Shiori-Agent/issues/1051)。维护者已确认正式 Cloudflare Tunnel、Windows 本地后端和单主人设备配对方案，并授权 A1 合并后继续实施。正式域名配置与真实移动网络验收另行记录；本决策不表示这些验收已完成。

## 为什么单独设置入口

A1 的随机回环 WebSocket 通过私有 stdout 把启动凭据交给 Electron，可以访问完整本机 RPC。手机需要页面、Cookie 和 WSS，且不能获得本机设置、插件注册和任意 IPC 权限。现有角色 presenter 包含运行配置和本地路径，服务广播还包含插件控制消息；只限制请求 method 不足以构成公网边界。

因此保留 A1 入口，增加稳定回环端口上的 HTTP/WS 服务供 cloudflared 转发。HTTP 框架使用现有依赖闭包中的 Starlette/Uvicorn，并把它们声明为直接生产依赖。一个进程仍只有一份 `DesktopBridgeServer`、dispatcher、runtime 和角色 Agent。

## 所有权

- `client_api.access` 与 `access_store` 管理实例标识、启用状态、HTTPS origin、端口、配对票据和设备授权。控制器由 `main.serve_bridge` 创建一次，不随模型配置换代。退出时先关闭手机入口，再关闭 bridge 和 runtime。
- `client_api.remote_server` 管理 HTTP/WS、实际代理来源与 Origin、Cookie、连接租约和有界收发。监听故障作为手机连接状态上报，不终止 Windows 本地服务。
- `client_api.gateway` 与投影模块只接受明确的角色/主聊天操作。它通过 `DesktopBridgeServer.invoke` 使用已有 dispatcher，在排队后、执行前重新检查授权。断线不取消已接纳的业务回合。
- 公网业务调用的接纳额度归进程中的实际未完成请求所有，连接断开不能退还额度；超额请求立即收到繁忙响应，不建立更多等待者。本机可信流和撤销控制不使用这份公网额度。进程关闭时同步结束尚未执行的响应等待。
- `client_api.media` 只为角色/消息明确引用的媒体签发不透明资源引用，读取仍要求设备鉴权和路径边界复核。客户端不能传任意本机路径。
- Windows 的 `remote.*` 管理操作只由可信本机流调用，不进入公网业务网关。桌面“手机连接”独立于模型设置事务，不把设备凭据存进 renderer 配置。

## 授权与身份

Windows 生成 5 分钟、一次性的高熵配对票据。二维码把票据放在 HTTPS URL fragment，配对页立即清除 fragment 并在确认后提交。成功后设置 `__Host-shiori-device` Cookie：Secure、HttpOnly、SameSite=Strict、Path=/，有效期 90 天。后端只持久化凭据摘要，配对票据只存在内存。

手机平台由这个入口登记为 Android，只是设备元数据，不授予额外权限。手机不能自报 renderer、owner、设备 ID 或 metadata 来取得权限。关闭接入保留登记但停止授权；撤销设备、变更 origin 和关闭接入会立即使对应连接失效。已经开始的聊天继续执行，仍排队的操作必须在执行前重新鉴权。

代理头不代表设备身份。服务只绑定 `127.0.0.1`，检查实际回环 peer、配置中的精确 Host 和 HTTPS 转发信息；HTTP 写操作和 WS 还要求精确同源 Origin。不启用 wildcard CORS，不接受单凭“来自隧道”访问数据。

## 业务和事件

公网首批操作为角色列表、打开角色主会话、历史分页、发送文字和取消回合。参数重新构造，角色会话由服务端派生，不允许选择任意外部渠道会话。角色、会话、消息和事件使用显式输出字段，不直接返回本机 presenter 的配置与任意 metadata。

手机主聊天复用现有 desktop 主会话来源和 Agent 工具链，因此可以按现有权限调用电脑工具。平台插件分工不限制这一能力；Windows 插件组件仍在 Windows 执行，手机不直接注册其通信 handler。

普通聊天事件可发送给手机，但插件桥接事件只投递给可信本机监听者。公网监听者不能让宿主误认为已有 Windows renderer 接收了插件调用。这个属性随 runtime generation 的监听迁移保持。

完整手机聊天页面、上传和媒体体验由 A3 扩展；持久请求去重、断线水位与状态恢复由 A4 实施。A2 不自动重放结果未知的请求，也不创建第二份 Agent。

## 验证边界

定向验证覆盖真实 HTTP/WS 的 Cookie/Origin、配对重放、持久化、撤销与排队竞争、慢连接隔离、原有 Agent/本机工具与同一会话、媒体越界、私有插件事件隔离，以及桌面控制与进程退出。

正式 Cloudflare Tunnel、域名 TLS、手机关闭 Wi-Fi 后的移动网络路径和真实手机浏览器仍须单独验收。部署顺序与既有 Vercel/DNS 记录保留见 [手机接入手册](../_handbook/mobile-access.md)。没有这些证据时，#1051 保持开启。
