# Android 初版：共享业务与独立移动布局

## 已确认的范围

维护者选择 Sasuga Cel/Lilac、M PLUS Rounded 1c 与少量 Q 版点缀；保留原有字号，聊天正文 15px、输入和控件 13px。全页面交互初稿扩展到 48 个页面后，本轮继续交付可安装、能连接现有后端的 Android 初版。对应 #1082 和 #1054；通知后台消费 #1055、Android 插件 #1056、服务器/WSL C 不在本轮实现。

## 业务与页面所有权

`apps/android` 是正式 Kotlin/WebView 工程。`apps/client/src/android` 是独立构建入口，`apps/client/src/mobile` 编排聊天、角色与设置导航。它们消费现有 `WebApp` 的 API、session store、controller、资源 owner 与离开保护，不复制原型的假数据或业务状态。Windows renderer 与普通 Web 保留现有布局。

移动导航为聊天、角色、设置；聊天菜单接入共享 overlay/history。角色概览、资料和模型分别展示；记忆、素材、账号、任务、外部会话、模型注册、高级设置、身份、设备管理、版本/诊断/重启继续使用共享功能视图。插件管理仅管理所连接后端，不能加载 Windows 插件 UI 或在 Android 执行 Windows 原生代码。

Sasuga 源码固定在 `ab59c801c0db7dbaa0b5d7267fa6231cd9cb47ed`，保留 MIT 声明和本地适配清单；字体随 APK 打包并附许可证。新增导航、Sheet、角色身份控件使用真实组件。共享功能视图保留原控件的业务契约，通过 Android 语义 token 与布局适配逐步统一视觉。两个 Tailwind 版本分别编译，命名层规定 shared 样式和 Sasuga utility 的顺序，避免旧 preflight 清掉组件边框。

## 同源连接与原生能力

App 加载所选 HTTPS origin 的 `/__shiori_android__/index.html`，只拦截该 origin 下固定前缀的静态资源，从 APK 读取。`/api`、上传、下载和 WebSocket 仍访问同一真实 origin，沿用阶段 A 的 HTTPS/WSS、设备配对 Cookie 和撤权机制；后端不用放开跨域。

每个完整 origin 使用独立 WebView profile；不支持 profile 隔离时要求更新 System WebView。入口接受实例地址与现有配对链接，并显示目标要求确认。票据不持久化；原生消息同时验证精确 origin、主框架、APK 入口及当前文档代。外部页面交系统浏览器，不能取得原生能力。

系统文件选择支持多选与取消；保存使用 SAF，分享使用 FileProvider。授权撤销取消待处理选择器和文件操作，异步编码、复制与迟到回执复查原操作生命周期。保存取消与成功严格区分。原生返回进入共享 Web history，保留覆盖层顺序和未保存草稿拦截。

## 2026-12-09 手机登录与返回

手机上的「登录」指用电脑生成的配对码授权当前设备。登录页支持 App 内扫码、粘贴配对链接与手动输入 HTTPS 地址，确认时展示目标实例域名。通过设置切换实例时保留原会话。新实例完成设备授权、建立连接且界面启动就绪后才保存为当前实例。用户取消后可以回到原页面。

系统栏、屏幕开孔和输入法避让由原生窗口处理。搜索由移动 Sheet 承载，共用消息检索和历史定位。插件配置占独立的一层，标题栏和系统返回都先回插件列表，并复用未保存修改保护。

## 验收边界

独立原型、构建与浏览器中的隔离 API 数据只能证明页面和接口装配。真机还需验证正式域名配对、真实聊天/附件、键盘、系统选择器、前后台和网络恢复；Debug APK 不等于完成 B 阶段全部出口，也不替代发布签名与更新方案。
