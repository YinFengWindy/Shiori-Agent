# Android 吟风陪伴：由手机主动维持与已配对电脑的连接

2026-12-31 · [B2 / #1055](https://github.com/YinFengWindy/Shiori-Agent/issues/1055) · 延续[跨端边界](2026-11-30-windows-android-clients.md)和[网页资源更新](2026-12-09-android-web-bundle-ota.md)。

## 决定

用户在手机设置中主动开启「吟风陪伴」。Kotlin 非导出前台服务经现有 HTTPS/WSS 入口直连选中的 Windows 后端，不依赖 WebView 和界面会话存活，不接入 Mi Push、FCM 或统一推送服务器。常驻通知显示 Shiori 品牌、吟风表情和实际连接状态，不增加底部按钮。退出界面释放浏览器和 OTA 会话，不等于关闭陪伴。

B2.1 只验证持续连接、身份隔离和恢复，不消费消息。服务类型采用 `specialUse`，清单注明用户开启的配对电脑连接状态监测用途。当前没有跨设备短信转发或有限时长的数据同步任务。若改变用途或分发渠道，需要重新核对类型和审核要求。Android 允许系统收回进程，不能保证待机期间网络始终可用。

## 权限和状态

- 选择范围是规范化 origin、实例 ID 和设备 ID。网页只从验证过的 `/api/session` 和业务连接 `ready` 取得身份。原生收到当前文档的启动确认和登录确认后才更新选择；尝试或取消其他登录不接管旧服务。开关按这三个字段分区，新授权默认关闭。只在本地保存选择和开启时间，不复制配对凭据。
- 仅设置操作可首次开启。拒绝通知权限时不启动；开启后系统撤销通知权限、禁用频道或撤权时停止连接，状态与开关意愿分开。主动关闭先持久化再停止，旧回调不得恢复。没有开机接收器或开机开关。系统回收后尽力恢复；重启或强停后等用户打开应用再检查。能查到用户请求结束进程的记录时，提示曾中断，不将所有回收或划掉任务都断言为强停。
- 通过确认来源的独立 WebView profile 读取唯一设备 Cookie，禁止向 JS 暴露凭据、跨来源重定向和默认 profile 回退。原生先校验 `/api/session`，再核对 `/api/notifications/ws` 首帧的 `protocol=1`、`instance_id`、`device_id`。握手成功本身不是已连接。401、身份错配或不支持的协议中止本次连接；临时网络错误退避重试。
- 后端复用代理与 Origin 校验、设备授权、连接上限、在线租约和主动撤权。专用连接只接受 JSON `ping`，复检授权并返回 `pong`，不订阅完整业务事件。手机在成功握手和每次回复后 25 秒发心跳，12 秒未收到回复则重连。无有效通信的服务端连接会被释放。
- 原生桥和清单变更需要新 APK，`runtime` 由 2 升为 3。专用 WSS 是独立的增量入口，本段未改公共 Client API 8 及网页存储代 1。旧后端不支持陪伴时不影响聊天。没有发布 APK 或 OTA 的隐含授权。

## 后续阶段，不由 B2.1 验收

B2.2 从持久消息补收，独立保存设备消费进度；首次启用及主动关闭后再开启都重新建立基线，网络恢复不重置。B2.3 仅静默眼前的会话，翻阅历史时不把没看到的新消息标为已读；同步已读并处理点击定位。B2.4 验收角色分组及解锁后展开 CG 的隐私边界。**连接健康、系统提交通知、用户读到消息是三个不同的结果。**

依据：[前台服务类型](https://developer.android.com/develop/background-work/services/fgs/service-types) · [停止前台服务应用](https://developer.android.com/develop/background-work/services/fgs/handle-user-stopping) · [Doze 与待机](https://developer.android.com/training/monitoring-device-state/doze-standby) · [独立 WebView 配置](https://developer.android.com/reference/androidx/webkit/ProfileStore)。
