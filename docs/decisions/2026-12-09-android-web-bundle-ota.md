# Android 界面资源 OTA

关联 #1081、#1054。维护者于 2026-12-09 确认保留 Kotlin/WebView 工程，通过独立更新源发布签名界面资源；另行确认开通 Cloudflare R2 按量计费订阅。此决定不迁移业务后端，也不引入 Expo/React Native 或 Capacitor。

## 发布与连接

`updates.windchant.online` 承载公开的版本清单、签名和不可变 ZIP。业务请求仍走用户选择的 Windows 实例；更新源不接收配对凭据、聊天内容或实例地址，也不成为 WebView 的 origin。现有 origin/profile 隔离、`/__shiori_android__/` 入口和原生消息准入规则保留。

首版提供手动发布工作流与相同的本地 CLI：构建完整共享客户端、打包、签名、上传、回读验证，最后更新渠道指针。首次上线可由 CLI 发布 preview；工作流合并到默认分支后提供 GitHub 的手动运行入口。stable 只允许从 main 发布，PR 不接触发布凭据。GitHub Actions 按渠道串行发布，发布器另检查服务端序号并进行条件写，避免旧任务覆盖新任务。

ZIP 按 SHA-256 命名，先发布且长期缓存；latest 清单最后发布，使用 no-store。回退发布使用新的递增序号指向旧的已验证 ZIP，不降低终端记录的最高序号。R2 仅存公开产物；发布 token 只授予目标 bucket 的读写权限，签名私钥与上传凭据分别保存为 GitHub secrets。私钥不进 Git、不放入 APK，不复用 APK debug 签名。

## 信任与兼容

`apps/android/ota.json` 是公开配置，包含更新源、RSA 公钥、keyId、runtime、clientApi、storageEpoch 和最低 APK code。RSA-3072 / SHA256withRSA 验证带固定域分隔符的 payload 原始字节；远程不能指定算法、密钥或任意下载 URL。公钥轮换通过 APK 更新。

首版 lane 为 runtime 1 / API 7 / storage 1，debug 使用 preview，release 使用 stable。APK code 2 / 0.1.1 首次支持 OTA。原生协议、后端 API 或不兼容的本地持久化变化需要新 APK/lane；不放宽现有客户端与后端 API 的精确匹配。一个 lane 内的数据必须允许此前健康包及内置包继续读取。

APK code 3 / 0.1.2 使用 runtime 2 / API 7 / storage 1。切换实例时，原生宿主需要界面确认新连接已通过设备授权。新 lane 隔开尚未实现此确认的旧界面包。

签名 envelope 使用 unpadded base64url 承载 JSON 原文及签名。已接受序号持久化，旧序号和同序号不同内容不生效；同一清单允许重试未完成下载。本地已验证资源不因断网或时间变化失效。首版不使用清单过期时间，因此序号防止已观察版本回放，不声称能单靠签名发现全新安装收到的历史有效清单。

APK 同时内置构建时间下限（可用 `SHIORI_ANDROID_BUILD_SEQUENCE` 固定），只接受晚于该构建的发布序号。APK versionCode 改变时先使用新的内置界面，保留最高已接受序号，避免旧下载包或旧 latest 覆盖新安装包。发行顺序为先构建 APK，再签发 OTA；主动回退仍使用更高的新发布序号。

## 下载与启动

更新器使用独立 HTTPS 连接，拒绝跨源跳转，校验签名、长度、ZIP 摘要、条目路径/重名/CRC、元数据及实际解压预算。完整资源先写入私有 no-backup 存储，再原子提交状态。ZIP 直接按条目读取，不解压到文件系统。某个版本缺资源时返回本地错误，不从后端、CDN 或其他版本补文件。

一个 UI 会话固定同一份资源。后台下载只暂存，不因下载完成、回前台、切实例或 Activity 重建换版。首版在应用进程运行期间检查下载，不承诺应用关闭后的系统定期下载。正在输入的内容不会被 OTA 强制刷新；既有内存草稿的退出/进程死亡语义没有改变。

下一次新会话试运行暂存包。React 子树实际提交、经过绘制帧后才向原生确认启动；`onPageFinished`、脚本开始执行和 WebSocket ready 都不能确认健康。确认核对当前 WebView、origin、主框架、文档代和随机 token。试运行期间原生遮罩阻止编辑，成功状态落盘后才允许交互。

本地入口/脚本失败、根渲染失败、前台启动超时或未确认试运行的进程中断，走上一健康包再到 APK 内置包的有限恢复路径。后台暂停不消耗启动超时。后端断网、鉴权失败、API 不兼容与普通业务错误不触发回退。启动确认只证明本地启动成功，其他页面的功能缺陷仍需要定向验收或重新发布修复。所有版本切换保留 profile、Cookie 和允许持久化的数据，不重放业务命令。

完整包清理只在没有活跃资源读取的新会话初始化阶段进行，保留当前、上一健康包和候选包。不能在 WebView 仍可能读取旧文件时删除其 ZIP。

## 用户入口与验收

“关于”页分别显示 APK 版本、当前和暂存界面版本、更新渠道与暂存状态，并提供检查/下载按钮；首版不提供热重载按钮。需要先安装一次支持 OTA 的 APK，此后同 lane 的界面、图片和前端逻辑可通过 OTA 更新。

验证围绕真实风险：Node 签名与 Kotlin 验签互通，篡改/错误密钥/错误 lane/旧清单拒绝，半包不激活，ZIP 限额与路径准入，启动提交与回退、旧文档不能确认新文档、后端离线不算坏包、发布指针最后写和并发冲突。普通样式不增加覆盖率测试，保留必要 CI。

真实 R2 发布和公网回读、可安装 APK、真机下一次启动激活与回退分别记录证据。编译、JVM 或浏览器结果不能替代真机结论。

参考：[Cloudflare R2 自定义域名](https://developers.cloudflare.com/r2/buckets/public-buckets/)、[R2 S3 API](https://developers.cloudflare.com/r2/api/s3/api/)、[Android AtomicFile](https://developer.android.com/reference/android/util/AtomicFile)、[Android 本地 Web 内容](https://developer.android.com/develop/ui/views/layout/webapps/load-local-content)。
