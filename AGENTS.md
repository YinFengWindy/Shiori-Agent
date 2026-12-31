# AGENTS.md

Shiori 是一个以角色为基底进行角色扮演的 Agent 助手：Python 后端 + Electron/React 桌面端，功能大多以插件形式提供。

## 先读什么

| 位置 | 内容 |
|---|---|
| `apps/backend/` | Python 后端：启动装配、Agent 回合、会话、记忆运行时、主动行为、桌面桥接 |
| `apps/desktop/` | Electron 主进程（`src/`，只提供通用原语，不放插件代码）与 React renderer（`renderer/src/`） |
| `apps/site/` | 官网、博客与更新日志：Astro 静态站（`https://www.windchant.online`），设计 token 与 Tailwind 主题直接引用桌面端；更新日志构建期读取 GitHub Release，发布 Release 时触发重部署；`pages-redirect/` 是 GitHub Pages 跳转页；`scripts/` 的图片脚本生成站点已提交的图片，站点构建只读已提交产物：`pnpm run site:stills` 先 `pnpm --filter shiori-desktop build`，再用隔离工作区（从真实工作区复制角色卡、其余为演示数据）启动真实桌面端截取展示区静图到 `src/assets/showcase/`，`pnpm run site:gallery` 生成相片带缩图到 `src/assets/gallery/` |
| `plugins/<id>/` | 插件包：`backend/`、`ui/`、`surface/`、`background/`、`manifest.yaml`、`tests/` |
| `packages/sdk/` | 统一 Shiori SDK（Python `shiori_sdk` + npm `@yinfengwindy/shiori-sdk`） |
| `docs/knowledge/` | 架构与领域知识：从 `index.md`、`map.md` 开始定位 owning module |
| `docs/decisions/` | 架构与产品决策：带日期的 Markdown（`YYYY-MM-DD-短标题.md`）。做或改这类决策时在这里新增或更新，不要写到其他 `docs/` 路径 |
| `docs/_handbook/` | 设计系统、插件指南与生成的 API 参考、插件教程、渠道/记忆/主动推送等专题手册 |

文档与源码冲突时以源码为准，并顺手修正文档。

## 工作流程

- 功能开发、缺陷修复与工作流续接使用 windflow，按请求选择入口与停止点；局部编辑、仅讨论或仅审查保持对应范围，已有确认继续复用。
- `main` 上不直接提交。代码改动在功能分支上进行，一个完整、可验证的改动单元完成后 commit。
- 功能分支默认推送并创建 Draft PR；未经明确要求不推送或合并到 `main`。
- PR 必须关联 Issue（`YinFengWindy/Shiori-Agent`，见 `docs/agents/issue-tracker.md`），写明变更摘要、实际验证结果和已知阻塞项；测试与构建通过、阻塞项清零后才可转 Ready 或合并。
- SDK 使用自定义 `A.B.C`：`A` 是整体 SDK 代际，`B` 允许破坏性 API 变更，`C` 是同一 `A.B` 兼容线内的兼容修复、功能与迁移；这不是标准 SemVer 的兼容含义，数值比较与范围语法不变。规则见 `docs/decisions/2026-11-05-sdk-version-policy.md`。版本唯一来源是 `packages/sdk/python/shiori_sdk/_version.py`。npm 包、宿主 `setup.py` 和 `packages/shiori-host-testing` 精确 pin 与它相同，由 `node scripts/check_sdk_release.mjs --align` 核对；没有 Unreleased 批次或 `sync_sdk_version.mjs`。manifest 仍写 `api: 4`，并显式声明兼容范围（新插件默认 `sdk: ">=4.2.0 <4.3.0"`，Python 为 `>=4.2.0,<4.3.0`）；不用 `^4.2.0` 代替上限。已核对跨线兼容的插件可明确覆盖多条线，宿主不为旧宽范围添加隐式上限。同一 `A.B` 线内不能给已有 Key/Protocol 增加必需方法或删改既有调用契约；破坏性整理提升 `B`，兼容扩展仍遵守扩展面冻结。缺 Key 时 setup 失败并留下 `PluginDiagnostic`。指南、生成 API 与变更记录分别在 `plugin-guide.md`、`plugin-api.md`、`plugin-changelog.md`；改了插座契约就重新生成 API 参考。
- 插件自身的 `version` 独立于 SDK 和桌面版本。SDK 变更兼容线不因此给每个插件升 patch；插件的 `shiori-sdk` 依赖要承认它要跑的 SDK。正式发版前，有包内容变化的已有插件只升一次 patch；新插件保留其选定的初始版本，未变插件不升号。`manifest.yaml` 与 `pyproject.toml` 的版本必须一致，同时更新消费方依赖约束和锁文件。
- 架构决策和产品决策放在 `docs/decisions/`（`YYYY-MM-DD-短标题.md`）。做出或修订这类决策时，在该目录新增或更新文件，不要散落到 `docs/` 的其他位置。`docs/knowledge/` 描述现状，`docs/_handbook/` 是手册。
- `docs/specs/`、`docs/plan/` 不进 git。
- 搜索前先限定范围，排除 `node_modules`、`dist`、`renderer-dist`、`__pycache__` 与 worktree 副本（`D:/Coding/Shiori.worktrees/`）。

## Android 打包与 OTA

- **APK 发布由仓库所有者 YinFengWindy 本人控制。** 只有本人明确要求发布本次 APK 时，才可上传、分发安装包或触发 APK 发布流程。本地打包、合并 PR 或发布界面 OTA 均不构成 APK 发布授权。
- Android 界面、图片和前端逻辑可发 OTA，前提是与已安装 APK 的 `runtime`、`clientApi` 和 `storageEpoch` 完全匹配，并满足最低 APK 版本要求。修改 Kotlin、Manifest 权限或内置信任公钥要重打 APK。若改动涉及原生桥协议、客户端 API 版本或不兼容的本地数据格式，还要更新对应兼容字段。兼容配置见 [ota.json](apps/android/ota.json)。
- 本地验收只交付正式签名的 Release APK，不使用 Debug 包。先在仓库根目录运行 `pnpm android:client:build`，再在 `apps/android/` 运行 `.\gradlew.bat :app:assembleRelease`，用现有正式签名并核对 [已发布 APK 清单](apps/android/published-apk.json) 的证书指纹。签名不可用时说明阻塞，不能另建签名或改交 Debug。内置界面、密钥和包保持在 Git 之外；不改动 CI 要求的验证。见 [Android 构建说明](apps/android/README.md#构建)。
- 发布 OTA 时，从已提交的源码手动触发工作流。Debug APK 使用 `preview`，Release APK 使用 `stable`。`stable` 只从 `main` 发布，`preview` 也允许 `codex/*` 分支。若同时交付 APK 和 OTA，先构建 APK，再签发序号高于该次 APK 构建序号的 OTA。见 [Android web OTA 工作流](.github/workflows/android-ota.yml)。
- 发布工具依次上传并回读资源包、签名清单，最后更新 `latest.json`。回滚用同渠道、同兼容版本的旧包签发更高序号。验收时分别确认公网清单已更新，以及真机退出重开后已启用目标界面版本。发布与回滚命令见 [OTA 发布手册](scripts/android-ota/README.md)。

## 验证

有代码改动时，汇报完成前必须跑过与改动范围相匹配的检查；失败先修，修不了就明确记录为阻塞，不能以「没跑」作为完成依据。局部改动跑相关测试及其直接调用者，跨模块或全局配置改动再扩大到全量；CI 要求的检查始终保留。

| 范围 | 命令 |
|---|---|
| Python 格式与 lint | `.venv\Scripts\black.exe --check .`、`.venv\Scripts\ruff.exe check .` |
| Python 测试 | 默认 `.venv\Scripts\pytest.exe` 跑 `tests/support/default_suite.py` 的约 1000 条宿主契约（`-W error`）。Ubuntu `check-and-test` 调用 `python -m scripts.select_tests`：始终包含这份契约集，再按相对 `main` 的 merge-base 补邻居（记忆↔agent、桥接↔agent、SDK→`packages/sdk/tests`）。插件套件只在 `verify_plugin_tests` 里跑。锁文件、CI workflow、`pytest.ini`、`default_suite`、`select_tests` 或无法归类的路径改为 `pytest --extended`。插件仍是 `verify_plugin_tests`，SDK 仍是 `verify_sdk`，这两条作业不按差异关掉。只改文档或 `apps/desktop/` 时仍只有默认契约集。 |
| Python 类型 | pyright：源码 `pyrightconfig.json`，测试 `--project pyrightconfig.tests.json` |
| 桌面端 / TypeScript | `pnpm lint`、`pnpm typecheck`、`pnpm test`（插件 UI：`pnpm desktop:test:plugin-ui`） |

- Python 一律用仓库 `.venv`（跨平台文档与脚本写 `uv run ...`），不要用 PATH 里的裸 `python` / `pytest` / `ruff` / `pyright`。
- 写测试的硬规则见下文。覆盖率不是合并条件。

## 代码原则

- 长期可维护性优先于局部省事；修根因，不做局部补丁式绕过。
- 失败即停：不写不必要的 fallback；业务层不吞错，让异常冒泡到边界层再处理。
- 直接调用 owning module / service，不无意义地加抽象层。
- 先复用现有的共享组件、util 和类型；同一段逻辑要在第二处出现时，抽成共享 helper 或 hook。这条只适用于同一 owner 内部（宿主内、单个插件内）；插件之间按依赖关系决定，见 `docs/decisions/2026-11-11-plugin-code-sharing.md`。
- 不建本地重复类型，不为绕过 TypeScript 去 cast 成临时替身类型；返回类型尽量交给推断，公共契约除外。
- 对外暴露的类型、函数、类写注释；关键分支写功能性注释。

## 模块边界

- 入口与顶层容器（`main.tsx`、页面根组件）只做状态装配、依赖拼接与视图分发，业务细节下放到独立 hook / module。
- 一个文件里的职责明显可以分开时就拆，沿天然边界拆（如 `XxxState` / `XxxActions` / `XxxSelectors`）；不要把大文件问题从页面平移到一个「万能 hook」。
- 路过时发现超过 600 行的业务文件，在答复里提一句「这个文件偏大、可能值得拆」即可，是否拆由用户决定，不自行发起大重构。
- 插件热重载：`supports_hot_unload` 默认 `true`，只有证实不能安全卸载的原生扩展才声明 `false`；声明 `contributes.channels` 的插件由宿主判定为不可代内重载，TTS/ASR 保持默认可重载。重载闭包含不可重载插件时整体拒绝代内替换，走需重启路径。`RUNTIME.on_drain` 只等待已接受的工作，可重复调用，不拆资源；清理放进 `ctx.effect`。
- 内核 `shiori_sdk.kernel` 的 700 代码行预算由 CI 强制检查（不计空行、注释和 docstring）；安装器与信任持久化归 bridge，共用静态准入及执行前复检归 `agent.plugin_host`，不得反向 import bridge/infra。边界见 `docs/decisions/2026-11-03-p8-installer-and-gates.md`。
- 插件系统四层重构期间（`docs/decisions/2026-10-22-plugin-system-four-layer-refactor.md`）冻结扩展面：不新增 capability、phase 或层。

## React

- 派生值在渲染时直接计算，或抽到 selector / 纯函数（dirty 判断、标题、可见状态等）；不要用 useEffect 把一个状态同步成另一个状态。
- 跨组件共享状态用项目里手写的 store + `useSyncExternalStore`（参考 `renderer/src/plugins/pluginEnabledStateStore.ts`）：没有变化时 snapshot 必须返回同一个引用，否则会无限重渲染。
- 异步回调、订阅、定时器里需要读最新值时，用现成的 `useLatestRef`，不要手写一堆 `ref.current` 镜像；hook 之间用显式参数和返回值协作。

## UI

设计系统全文见 `docs/_handbook/design-system.md`，以下几条是硬约束：

- 页面里不写对功能进行叙述的文字（看板娘台词表是 owner 认可的例外）。
- 控件优先用共享类名：插件可用的在 `@yinfengwindy/shiori-sdk`，宿主专用的在 `renderer/src/shared/styles.ts`。不要另写一套手写 Tailwind 串。
- 颜色、圆角、阴影、动效一律走语义 token 或语义类，不写死值；legacy 别名（`--bg`、`--panel`、`*-primary` 等）新代码不用。
- 焦点样式由 `styles.css` 统一提供，组件里不写 `focus:ring-*` / `focus:border-*`；确实要退出的，在注释里说明原因。
- 新增循环动画或较大位移，必须在 `styles.css` 的 `prefers-reduced-motion` 块里给出降级。
- 功能图标只用 `shared/icons.tsx` 或 `@phosphor-icons/react`，不要自绘；`shared/ui/icons` 只放品牌母题。

## 测试放哪

| 被测代码 | 测试位置 |
|---|---|
| TypeScript 源文件 | 同目录并列（`main.ts` / `main.test.ts`）；e2e 放 `apps/desktop/tests/` |
| `apps/backend/` | `tests/backend/`，目录结构镜像源码 |
| `apps/site/` | `apps/site/tests/`：发布边界、可访问性和关键导航的构建产物断言（`pnpm run site:test` 先 `astro build` 再跑，更新日志读 `tests/fixtures/releases.json` 不联网） |
| `plugins/<id>/` | `plugins/<id>/tests/`，自包含；测试支持来自 `shiori-sdk[testing]`，不依赖根 conftest（见 `docs/agents/plugin-testing.md`） |
| `packages/sdk/` | `packages/sdk/tests/`，结构镜像 `python/shiori_sdk/` |
| 宿主测试 fixture 包 | 包在 `packages/shiori-host-testing/`，测试在 `tests/backend/shiori_host_testing/` |

每个测试文件只测对应源文件的行为。

## 写测试

- 默认只保留业务主链路与高后果失败的自动回归：持久化、权限与隔离、外部协议、取消与资源清理、失败恢复、可访问性。新增测试要说明它独立守住哪种失败，不按组件或 helper 数量配套测试。
- 普通文案、装饰、布局数值、图片编码/尺寸预算、简单展示映射和框架已保证的赋值行为，不单独维护常规单测。视觉效果通过改动时的定向检查确认；影响焦点、交互命中区、可访问性或内容丢失的布局约束仍保留。
- **NEVER** 为了提高覆盖率加测试。覆盖率上升不能作为新增用例或合并的理由。PR 若只因覆盖率上升而加测试，不要加。仓库没有覆盖率门槛；`pytest-cov` 只是开发依赖，**NEVER** 添加 `fail_under` 或覆盖率 CI。
- 新用例必须能单独抓住一种失败：行为、顺序、参数、真实装配或隔离边界。**NEVER** 加只检查 mock 是否被调用、提示词子串、构造参数回声、或同义词/输入矩阵的测试。
- 优先补进已有测试文件。默认契约集是故意收窄的；不要把新文件写进 `tests/support/default_suite.py`，除非每次 CI 都必须守住这条宿主契约。
- 选择模型在 `tests/support/default_suite.py` 和 `scripts/select_tests.py`。归类不了就加宽到 `pytest --extended`，不要缩成更少的路径。

## 平台与编码

- 文本文件一律 UTF-8；用脚本写文件时显式指定编码；源码里不用 Unicode 转义来写可见字符。
- Node 依赖只通过根目录的固定版本 pnpm workspace 管理，只维护 `pnpm-lock.yaml`，不要新增 `package-lock.json`。
- `pnpm dev` 的 Python bridge 由 `apps/desktop/src/bridge/bridgeClient.ts` 启动 `.venv` 里的解释器，不改成依赖 PATH。
- Python 风格：ruff（`E4/E7/E9/F`）+ black，line-length 88。

## Agent skills

- 仓库不提供项目级 skills。Windflow 还在迭代，使用用户级安装：`npx skills@latest add YinFengWindy/windflow -g`。阶段技能名为 `wf-*`，可单独调用；总入口 `windflow` 按阶段加载它们。
- Issue tracker：`docs/agents/issue-tracker.md`
- 分诊标签：`docs/agents/triage-labels.md`
