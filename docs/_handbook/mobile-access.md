# 从手机连接 Windows 上的 Shiori

本手册对应 [A2 / #1051](https://github.com/YinFengWindy/Shiori-Agent/issues/1051)。后端、角色数据和电脑工具继续运行在 Windows；手机使用同一实例。完整手机聊天页面与附件上传由 A3 交付，Android App 由 B1 交付。

连接路径：手机 HTTPS/WSS → 自有子域名 → 正式 Cloudflare Tunnel → Windows 上的 cloudflared → Shiori 手机入口。Windows 桌面端仍通过独立的本机可信连接使用后端。

## 准备域名

域名可以在其他注册商购买和续费，网站也可以继续部署在 Vercel。常规免费配置把根域名的权威 DNS 接入 Cloudflare，并为 Shiori 新建一个子域名，例如 `shiori.example.com`。

1. 从现有 DNS 服务导出完整记录，检查官网、其他子域名、邮箱和验证 TXT。公开 DNS 查询和 Cloudflare 自动扫描都不能保证枚举所有记录。
2. 在 Cloudflare 添加根域名并选择计划；导入记录后与导出清单逐项核对。已有 Vercel 网站可以继续使用原有有效记录，先设为 **DNS only**。若原网站经过 CDN 或其他中间服务，先核对其外部 DNS 配置要求，不用通用 Vercel 示例覆盖现有链路。
3. 按 Cloudflare 指引处理 DNSSEC，再在注册商处设置 Cloudflare 为这个域名分配的两个 nameserver。不要更换域名注册商或迁移网站项目。
4. 等域名显示 Active，再验证原网站、跳转、证书及其他已有业务。Vercel 项目的 Domains 页面应继续显示有效配置。

## 配置 Shiori

在 Windows 的 **设置 → 手机连接** 中填写：

| 配置 | 示例 | 作用 |
| --- | --- | --- |
| 实例地址 | `https://shiori.example.com` | 手机访问的唯一 HTTPS origin，不带路径、查询或片段 |
| 本机端口 | `18765` | cloudflared 连接的稳定端口 |
| 手机连接 | 开启 | 开放配对后的手机业务接口；默认关闭 |

设置区显示本机转发地址，如 `http://127.0.0.1:18765`。若端口占用，会显示错误；修正端口后同时更新 Tunnel 的 Service URL。服务不会悄悄换到另一个端口。

不要把 Tunnel 指向桌面可信连接的随机端口或 `/bridge`。手机入口不接受桌面启动凭据，也不提供本机设置、插件注册或任意 IPC。

## 创建正式 Tunnel

按 Cloudflare 当前的 [Get started](https://developers.cloudflare.com/tunnel/get-started/) 页面操作。控制台位置截至 2026-11-30 为 **Networking → Tunnels**。

1. 创建命名 Tunnel，例如 `shiori-windows`。
2. 在这台 Windows 电脑上安装官方 cloudflared，按控制台给出的命令运行 connector。需要随 Windows 启动时，按官方 Windows service 流程安装。管理 token 只留在这台电脑上，不写入仓库，也不发给手机。
3. 给 Tunnel 添加 **Published application** route，Hostname 为选定子域名 `shiori.example.com`，Service URL 为 Shiori 显示的 `http://127.0.0.1:18765`。
4. **HTTP Host Header 留空**，由 cloudflared 保留请求原有的公共 Host。手动覆盖会额外添加 `X-Forwarded-Host`，触发手机入口的严格代理检查；不要为此放宽后端校验。保留 Cloudflare 转发的 HTTPS scheme。
5. 核对该子域名的 DNS 记录指向此 Tunnel，代理状态为 **Proxied**。该入口只用于这个实例，不配置到官网的 Vercel 项目。
6. 如果账户存在覆盖所有子域名的缓存规则，为手机入口排除缓存；配对、会话、实时连接和媒体响应均为私有数据。

由 Cloudflare 终止公网 TLS，cloudflared 与同机 Shiori 使用回环 HTTP；不需要家宽公网 IP，也不需要把 Shiori 端口绑定到 `0.0.0.0` 或映射路由器端口。不要用临时 Quick Tunnel 作为正式实例地址。

在 Shiori 点击连接检查。检查使用一次性 challenge 验证公共 HTTPS 地址确实到达当前运行实例，并检查实例标识；任意 HTTP 200 不算成功。连接检查通过仍不能替代手机移动网络验收。

## 配对与撤销

1. Windows 中生成配对二维码。
2. Android 手机扫描并在同源配对页确认设备名称。链接中的一次性凭据放在 fragment 中，页面读取后立即清除，不放在查询字符串里。
3. 配对成功后，浏览器保存 `Secure`、`HttpOnly`、`SameSite=Strict` 的 host-only Cookie；手机没有 Cloudflare 管理 token。
4. 桌面可以查看和撤销已配对设备。配对链接 5 分钟后过期，生成新链接会替换旧链接；设备凭据有效期为 90 天，过期后重新配对。

关闭手机连接会停止外部授权并断开手机连接，保留设备登记供再次启用。更换实例域名需要重新配对。撤销设备后，即使旧 WebSocket 尚未关闭或请求已排队，也不能继续获取数据或开始新操作；已被业务服务接纳的聊天仍按 A1 生命周期继续执行。

手机通过配对后的角色主聊天调用现有 Agent。Agent 沿用电脑上已启用的工具及其权限，截图、文件操作和电脑操作仍作用于这台 Windows 电脑。手机不能直接伪造 Windows renderer，也不会加载 Windows 插件 UI/background/surface。

## 接口边界

| 路径 | 授权 | 用途 |
| --- | --- | --- |
| `/`、`/pair` | 无业务读取权限 | 配对与连接状态页 |
| `POST /api/pair` | 一次性配对凭据 + 精确 Origin | 登记设备并设置 Cookie |
| `GET /api/session` | 设备 Cookie | 当前实例与设备身份 |
| `WS /api/ws` | 设备 Cookie + 精确 Origin | 允许的角色、主聊天、分页与取消操作，以及经过投影的聊天事件 |
| `GET /api/media/{id}` | 设备 Cookie + 已授权的不透明资源 ID | 读取角色/聊天明确引用的媒体 |
| `GET /api/check/{nonce}` | 本机临时创建的探测 challenge | 连接检查，无角色或历史数据 |

HTTP origin 必须与配置匹配；代理头只说明传输方式，不代表用户身份。输入不接受设备、平台、renderer 或本地路径自报权限。公网角色与消息输出不包含模型配置、插件私有状态或任意 metadata，插件控制事件也不发送给手机。

A2 不接受直接上传附件或任意本机文件路径，媒体读取使用服务端明确授予的资源 ID。A3 会在这个授权边界上增加上传和完整媒体体验。

## 验收与排查

真实外网验收必须在手机关闭家中 Wi-Fi 后进行：

- 未配对时不能读取角色/历史；配对后同一实例可访问授权业务接口和 WSS。
- 聊天流式事件正常，手机发起的受控电脑工具确实在 Windows 执行，结果进入同一主会话。
- 撤销设备和关闭接入后，旧凭据及旧连接不能继续访问；Windows 本地使用不受影响。
- 停止 cloudflared 后手机显示不可达；Windows 仍可聊天。重启隧道不会创建第二份 Agent。
- 退出 Shiori 后手机入口不可达，没有残留后端进程。

若官网正常、手机入口不通，分别核对 Tunnel connector 状态、Hostname/Service URL、Shiori 的接入开关和端口、Host/HTTPS 转发以及设备配对状态。不要为排障关闭设备鉴权、放宽为任意 Origin 或转发私有 `/bridge`。

自动 HTTP/WS 测试只证明受控代理条件下的行为。域名切换、正式 Tunnel、真实移动网络及手机浏览器/Android WebView 的结果单独记录在 #1051；完整聊天 UI 联合验收在 #1052。

## 官方资料

- [Cloudflare 添加域名、核对记录、修改 nameserver](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/)
- [Cloudflare 正式 Tunnel](https://developers.cloudflare.com/tunnel/get-started/)
- [Tunnel origin 参数](https://developers.cloudflare.com/tunnel/reference/origin-parameters/)
- [Vercel 自定义域名](https://vercel.com/docs/domains/working-with-domains/add-a-domain)
