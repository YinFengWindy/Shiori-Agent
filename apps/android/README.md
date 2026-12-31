# Shiori Android

Android 8.0 及以上的原生应用壳。业务界面来自仓库的共享客户端构建，连接现有 Windows 后端；本工程不复制角色、聊天、设置或设备授权逻辑。

## 构建

固定使用 JDK 17、Android SDK 36、Gradle 8.11.1、Android Gradle Plugin 8.10.1、Kotlin 2.2.21。需要当前 Android System WebView 支持 `WEB_MESSAGE_LISTENER` 和 `MULTI_PROFILE`。

先在仓库根目录运行共享客户端构建，再在本目录构建 APK：

```powershell
pnpm android:client:build
$env:JAVA_HOME = 'C:/Program Files/Java/jdk-17'
$env:ANDROID_HOME = 'D:/DevTools/Android/Sdk'
./gradlew.bat :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
```

上述环境变量只影响当前 PowerShell 进程。其他开发机使用自己的 JDK 与 SDK 位置，也可在未跟踪的 `local.properties` 配置 `sdk.dir`。

APK：`app/build/outputs/apk/debug/app-debug.apk`。应用 ID 为 `online.windchant.shiori`。Debug APK 使用本机 Gradle debug key 签名，适合人工验收；不代表正式发布签名。

`app/src/main/assets/client/` 是生成目录，不进 Git。打包任务会验证入口存在，缺少真实共享客户端时拒绝生成 APK。仅检查 Kotlin 编译可运行 `:app:compileDebugKotlin`。

## 发布正式 APK

每个 Android 版本使用独立的 GitHub Release 标签 `android-vA.B.C`。GitHub 上的 APK 与 Android 发布方已公开的签名原件逐字节相同。

1. 在 Android 发布端构建并签名新 APK，递增 `versionCode`。用 `apksigner verify --print-certs <apk>` 核对正式签名证书，用 `aapt dump badging <apk>` 核对包名 `online.windchant.shiori`、`versionName`、`versionCode` 和 release 构建。私钥始终由 Android 发布方保管。
2. 对签名原件运行 `Get-FileHash -Algorithm SHA256 <apk>`，将同一文件发布到 `https://updates.windchant.online/android/apk/<version>/Shiori-<version>-release.apk`。每个版本保留自己的固定地址。
3. 在同一提交更新 `version`、`versionCode` 和小写 `sha256`。`signerSha256` 是受信任的正式签名证书 SHA-256 指纹，常规升级继续使用原值。见[已发布 APK 清单](published-apk.json)。
4. 从仓库根目录运行下方预检。第二个参数指定一个尚未创建的输出目录，其父目录需已存在。核对成功后，在含该清单的提交上创建并推送对应的 `android-vA.B.C` 标签。

```powershell
$version = (Get-Content apps/android/published-apk.json -Raw | ConvertFrom-Json).version
node scripts/android-release/prepare.mjs "android-v$version" "$env:TEMP/shiori-android-$version" "$env:ANDROID_HOME/build-tools/36.0.0"
```

工作流在校验摘要、签名和包信息后上传 APK 与 `SHA256SUMS.txt`，以 `--latest=false` 发布正式版。官网更新日志收录 Android 版本，Windows 下载按钮继续使用仓库的 Latest Release。若只有站点部署失败，在 Actions 中重跑失败的部署 job 即可。

## 连接与实例隔离

入口接受 HTTPS 实例地址、现有 `/pair#ticket` 链接、系统分享的纯文本链接和 `shiori://connect?url=<编码后的 HTTPS 链接>`。首次连接时，在电脑端「设置 → 手机连接」生成二维码，在手机上点「扫描配对二维码」。已有配对链接或已配对电脑的 HTTPS 地址时，可选「使用配对链接或地址」。扫码、粘贴和系统分享都使用同一套地址校验，在用户确认目标实例后进入共享客户端配对。实例地址只保存规范化 origin；配对票据仅存在本次操作内存，不写设置、日志或 Activity 保存状态。

应用加载 `https://选定实例/__shiori_android__/index.html`。只有精确选定 origin 下的 `/__shiori_android__/` 由本次会话固定的内置资源或已验证 OTA ZIP 返回；缺少的文件返回本地 404，不会混入其他版本或请求后端。`/api` 与 WebSocket 仍走该实例的 HTTPS/WSS 和原有配对 Cookie。客户端构建 base 必须是 `/__shiori_android__/`。

每个 origin 使用独立 WebView profile，以 SHA-256 派生名字，隔离 Cookie 和本地网页存储，包括同一 host 不同端口。登录其他实例时保留原 WebView，并取消未交接的本机文件操作。取消登录或配对出错时可返回原页面。新页面确认启动并成功完成设备身份验证后才保存新 origin 并关闭旧页面。无法提供 profile 隔离的旧 WebView 会明确要求更新，不回退到共用 Cookie。

原生消息对象 `ShioriAndroid` 只允许选定 origin，回调另校验主框架和当前 APK 入口。其他主页面导航转到系统浏览器；HTTPS 证书错误取消，不提供忽略入口。未开启任意 JavaScript interface、file URL 访问或明文传输。

## 吟风陪伴（B2.1）

手机「设置 → 吟风陪伴」默认关闭。首次开启时允许通知；拒绝后可从「通知设置」返回重试。小米手机可以从「后台运行与省电」进入应用详情，按系统版本检查后台省电策略。开关只在应用设置里，常驻通知不带操作按钮。退出界面不会关闭服务，手机重启后首次打开 Shiori 才尝试恢复。主动关闭后不恢复。

验收要使用带有 `/api/notifications/ws` 的同分支电脑后端和新 APK。旧后端仍可聊天，但没有陪伴入口。当前只显示电脑连接状态，不会弹出角色消息。连接协议和失效边界见[决策记录](../../docs/decisions/2026-12-31-android-companion.md)。

真机验收：

1. 拒绝通知权限后确认没有常驻通知，返回系统授权后显式开启。检查 Shiori 图标、吟风头像和连接文案，浅色和深色各看一次。
2. 退出应用界面、锁屏，Wi-Fi 与移动网络互切；中断并恢复隧道、重启电脑。确认通知在等待和已连接之间切换，恢复时没有重复通知。
3. 取消候选登录应保留原连接；登录新实例不继承旧开关。撤销手机授权后检查连接关闭，旧通知消失。
4. 分开记录清后台、进程回收、手动强停、重启的结果。再次打开时，原来启用的应尝试恢复；在设置中关闭后重复上述步骤，不应再出现常驻通知。
5. 同机、同网络和相近待机时长对比开启与关闭的耗电，记录机型、系统版本、后台策略、断线及恢复时间。JVM 测试不能替代这些数据。

## 原生消息协议

请求为 JSON 字符串：`{id, method, payload}`；响应为 `{id, result}` 或 `{id, error: {message}}`。所有动作由当前共享客户端显式调用。

| 方法 | 结果/行为 |
|---|---|
| `info` | `{version, platform: "android", protocol: 1, ota, capabilities: {connectionReady: true, companion: true}}`；版本始终是 APK 版本，`ota` 单独标识客户端资源 |
| `otaCheck` | 检查并下载兼容更新，返回 `ota` 状态；不会重启或替换正在编辑的页面 |
| `bundleReady` | 当前文档以原生 `bootToken` 和精确 runtime/API/storage epoch 确认实际 React 提交；结果 `{accepted}` |
| `connectionReady` | 支持陪伴的 APK 接收 `{instanceId, deviceId}`，旧版仍为 `{}`。共享客户端进入已认证的 `ready` 状态后调用。`{accepted: true}` 表示原生端已记录当前文档的登录确认，与 `bundleReady` 都到达后才切换实例 |
| `companionStatus` | 返回当前已确认实例的 `{enabled, state}`，开关意愿与实际连接状态分开 |
| `setCompanion` | `{enabled}`，需要时等待通知权限结果，返回与状态查询相同的结构 |
| `openCompanionSettings` | `{section: "notifications" \| "battery"}`，只允许应用通知设置或应用详情 |
| `bundleFailed` | 当前文档报告根界面启动失败；启动试运行回退，已经确认的会话只安排下次启动恢复 |
| `saveFile` | `{name,mime,base64}`，最多 64 MiB；系统创建文档，完成写入后返回 `saved`，取消返回 `cancelled` |
| `shareFile` | 同上；FileProvider 临时只读授权；用户选择分享目标后返回 `shared`，退出选择返回 `cancelled`。选中目标不代表对方已经上传或发送完成 |
| `cancelFileOperations` | 取消当前授权下未完成的保存、分享和上传选择；旧系统回调不能认领新请求 |
| `copyText` | `{text}` 写入系统剪贴板 |
| `openExternal` | `{url}`，只允许 HTTP、HTTPS、mailto，通过系统应用打开 |
| `openConnection` | 打开本机实例登录页，调用方先完成共享客户端草稿离开确认 |

保存和分享通过私有缓存文件流式解码，不接受原生文件路径。分享文件在满一天后的下一次应用启动清理，避免分享目标仍在读取时删除文件。文件选择使用系统 SAF，支持多选、取消和 content URI，无需存储权限。仅用户主动扫码时由应用内的 ZXing 扫描器请求相机权限，拒绝或取消后仍可粘贴配对链接。普通 WebView 下载不能绕过上述入口。

系统文件请求使用不会在 Activity 生命周期内重复的 requestCode；恢复时只保存计数器。授权失效会使旧请求失效，写入每个数据块前检查原授权代，尽力删除本次未完成的新文档，并撤销尚未交接的分享 URI 授权。

## 客户端资源更新

`ota.json` 是公开的更新源与 RSA-3072 公钥配置，不包含私钥。Debug 使用 `preview`，Release 使用 `stable`；原生运行时、Client API、网页存储兼容代必须精确匹配。本地构建 0.1.4（code 5）使用 runtime 3 / API 8 / storage 1。0.1.3（code 4）仍在 runtime 2，不能通过界面 OTA 获得原生陪伴服务。桥接协议版本仍为 1，按能力协商新增方法。

原生端访问独立静态更新源的签名 `latest.json`，使用固定 RSA PKCS#1 v1.5 / SHA-256 验证原始 payload 字节。验证完整 ZIP 的长度、SHA-256、全部路径、文件数、实际解压字节数与 CRC 后，才把资源写为待应用状态。ZIP 直接按条目读取，绝不解压到文件系统。发布序号的最高记录不会因本地回退下降；相同序号只允许完全相同的签名 payload。网络请求不接受来自页面的 URL、不跟随重定向，也不使用业务配对凭据。

资源存放在应用私有且不备份的目录。每次新会话重新验证本地下载包，整个会话固定一个完整资源来源。恢复前台、Activity 重建、外部链接和切换实例都不会应用新包。显式退出后重新打开，或应用进程重启，才会选择待应用更新。后台下载依赖应用进程仍在运行；没有 WorkManager，不承诺关闭应用后的定时下载。

候选包加载前先持久化试运行状态。原生启动遮罩阻止用户在成功确认前编辑，React 真实提交后才发送启动确认。30 秒启动预算仅计算前台时间，并保留于进程会话中；后端离线、401、API/TLS 失败或 WebSocket 协议不兼容都不影响本地启动确认。未确认的进程死亡、必要本地资源失败或根界面错误会隔离该 ZIP，并依次恢复上一可用包、内置包；即使内置包也无法启动，仍保留原生连接设置。更新不会迁移或清空 Cookie、profile、localStorage 或业务待确认操作，内存草稿保持原本的进程生命周期。

APK 版本从 code 2 / 0.1.1 起支持 OTA。构建写入 `OTA_BUILD_SEQUENCE` 毫秒时间下限；下载资源发布序号必须严格晚于 APK 构建，防止新 APK 被旧客户端重新覆盖。APK code 改变后先使用新内置资源，同时保留已接受序号防回放。可复现构建应在整个构建期间显式设置 `SHIORI_ANDROID_BUILD_SEQUENCE` 为固定的构建毫秒时间；正常发布先构建 APK，再发布 OTA。早于安装包的更新会明确显示“该更新早于安装包”。发布者可以用更高序号重发已知可用的旧内容，作为主动回滚。

新安装包还会校验嵌入的 `bundle-info.json` 与 `ota.json` 兼容代，并校验生成的 `CLIENT_API_VERSION`。签名密钥更换需要发布预置信任公钥的新 APK，不能由远端更新自行替换信任身份。

## 验证范围

JVM 定向测试覆盖生产配对链接格式、票据不进入持久 origin、同 host 不同端口 profile 隔离、主框架与来源准入、资源路径穿越、文件参数，以及读取或写入期间撤权后的字节流中止。

真机仍需验收：相机权限拒绝、扫码取消与成功、配对错误后返回原实例、横屏与刘海安全区、现有后端真实配对、退出重进恢复、跨实例 Cookie 隔离、网络切换重连、系统返回与草稿拦截、键盘遮挡、文件多选/取消、保存取消/成功、分享取消/选择目标、应用进入后台后恢复。不以 JVM 测试或成功打包代替这些设备结果。
