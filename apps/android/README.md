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

## 连接与实例隔离

入口接受 HTTPS 实例地址、现有 `/pair#ticket` 链接、系统分享的纯文本链接和 `shiori://connect?url=<编码后的 HTTPS 链接>`。每次外部链接都会显示目标实例并要求用户确认。实例地址只保存规范化 origin；配对票据仅存在本次操作内存，不写设置、日志或 Activity 保存状态。

应用加载 `https://选定实例/__shiori_android__/index.html`。只有精确选定 origin 下的 `/__shiori_android__/` 由 APK assets 返回；`/api` 与 WebSocket 仍走该实例的 HTTPS/WSS 和原有配对 Cookie。客户端构建 base 必须是 `/__shiori_android__/`。

每个 origin 使用独立 WebView profile，以 SHA-256 派生名字，隔离 Cookie 和本地网页存储，包括同一 host 不同端口。切换实例销毁旧 WebView 与未交接的本机操作。无法提供 profile 隔离的旧 WebView 会明确要求更新，不回退到共用 Cookie。

原生消息对象 `ShioriAndroid` 只允许选定 origin，回调另校验主框架和当前 APK 入口。其他主页面导航转到系统浏览器；HTTPS 证书错误取消，不提供忽略入口。未开启任意 JavaScript interface、file URL 访问或明文传输。

## 原生消息协议

请求为 JSON 字符串：`{id, method, payload}`；响应为 `{id, result}` 或 `{id, error: {message}}`。所有动作由当前共享客户端显式调用。

| 方法 | 结果/行为 |
|---|---|
| `info` | `{version, platform: "android", protocol: 1}` |
| `saveFile` | `{name,mime,base64}`，最多 64 MiB；系统创建文档，完成写入后返回 `saved`，取消返回 `cancelled` |
| `shareFile` | 同上；FileProvider 临时只读授权；用户选择分享目标后返回 `shared`，退出选择返回 `cancelled`。选中目标不代表对方已经上传或发送完成 |
| `cancelFileOperations` | 取消当前授权下未完成的保存、分享和上传选择；旧系统回调不能认领新请求 |
| `copyText` | `{text}` 写入系统剪贴板 |
| `openExternal` | `{url}`，只允许 HTTP、HTTPS、mailto，通过系统应用打开 |
| `openConnection` | 打开本机实例设置，调用方先完成共享客户端草稿离开确认 |

保存和分享通过私有缓存文件流式解码，不接受原生文件路径。分享文件在满一天后的下一次应用启动清理，避免分享目标仍在读取时删除文件。文件选择使用系统 SAF，支持多选、取消和 content URI，不请求存储或相机权限。普通 WebView 下载不能绕过上述入口。

系统文件请求使用不会在 Activity 生命周期内重复的 requestCode；恢复时只保存计数器。授权失效会使旧请求失效，写入每个数据块前检查原授权代，尽力删除本次未完成的新文档，并撤销尚未交接的分享 URI 授权。

## 验证范围

JVM 定向测试覆盖生产配对链接格式、票据不进入持久 origin、同 host 不同端口 profile 隔离、主框架与来源准入、资源路径穿越、文件参数，以及读取或写入期间撤权后的字节流中止。

真机仍需验收：现有后端真实配对、退出重进恢复、跨实例 Cookie 隔离、网络切换重连、系统返回与草稿拦截、键盘遮挡、文件多选/取消、保存取消/成功、分享取消/选择目标、应用进入后台后恢复。不以 JVM 测试或成功打包代替这些设备结果。
