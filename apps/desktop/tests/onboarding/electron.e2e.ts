import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { resolve } from "node:path";
import { _electron, type Page } from "playwright";

const output = resolve(".test-tmp-root/onboarding-qa");
await mkdir(output, { recursive: true });
const isolated = await mkdtemp(resolve(output, "electron-run-"));
const home = resolve(isolated, "home");
await mkdir(home);
async function launch() {
  const app = await _electron.launch({
    executablePath: resolve("apps/desktop/node_modules/electron/dist/electron.exe"),
    args: [resolve("apps/desktop/tests/onboarding/electronBootstrap.cjs")],
    env: { ...process.env, SHIORI_QA_HOME: home, SHIORI_DESKTOP_USER_DATA_DIR: resolve(isolated, "user-data"),
      SHIORI_DESKTOP_WORKSPACE: resolve(home, ".shiori", "workspace"),
      SHIORI_RENDERER_DEV_SERVER_URL: process.env.SHIORI_QA_URL ?? "http://127.0.0.1:5187" },
  });
  // The hidden plugin-host background window may open before the main window.
  const isMainWindow = (window: Page) => new URL(window.url()).pathname.replace(/\/index\.html$/, "/") === "/";
  const page = app.windows().find(isMainWindow) ?? await app.waitForEvent("window", { predicate: isMainWindow });
  page.setDefaultTimeout(20_000);
  return { app, page };
}
/** Clicks through 吟风's lines until the step's card heading appears. */
async function reveal(page: Page, name: string) {
  const target = page.getByRole("heading", { name, exact: true });
  for (let attempt = 0; attempt < 40 && !(await target.isVisible()); attempt += 1) {
    await page.getByRole("button", { name: "继续对话" }).dispatchEvent("click").catch(() => undefined);
    await page.waitForTimeout(200);
  }
  await target.waitFor();
}
/** Record the first destination from document creation, including a workspace mounted behind the splash. */
async function observeStartup(page: Page) {
  await page.addInitScript(() => {
    let sawSplash = false;
    const observer = new MutationObserver(() => {
      const workspace = document.querySelector(".app-frame");
      const onboarding = document.querySelector('[data-testid="onboarding-page"]');
      if (workspace || onboarding) {
        const destination = workspace ? "workspace" : "onboarding";
        document.documentElement.dataset.startupPath = sawSplash ? `splash -> ${destination}` : destination;
        observer.disconnect();
      } else if (document.querySelector('[data-testid="startup-splash"]')) {
        sawSplash = true;
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  });
}
let current = await launch();
try {
  await observeStartup(current.page);
  await current.page.reload();
  await reveal(current.page, "注册模型");
  assert.equal(await current.page.locator("html").getAttribute("data-startup-path"), "splash -> onboarding");
  await current.page.getByRole("button", { name: "跳过" }).click();
  await current.page.locator(".app-frame").waitFor();
  await current.page.reload();
  await current.page.locator(".app-frame").waitFor();
  assert.equal(await current.page.locator("html").getAttribute("data-startup-path"), "splash -> workspace");
  await current.page.getByTestId("startup-splash").waitFor({ state: "hidden" });
  await current.app.close();
  current = await launch();
  await reveal(current.page, "注册模型");
  await current.page.getByRole("textbox", { name: "模型", exact: true }).fill("onboarding-qa");
  await current.page.getByRole("spinbutton", { name: "上下文窗口", exact: true }).fill("128000");
  await current.page.getByRole("textbox", { name: "Base URL", exact: true }).fill("http://127.0.0.1:9/v1");
  assert.equal(await current.page.getByLabel("API Key", { exact: true }).getAttribute("type"), "password");
  await current.page.getByLabel("API Key", { exact: true }).fill("${SHIORI_QA_TEST_KEY}");
  await current.page.getByRole("button", { name: "保存并继续" }).click();
  await reveal(current.page, "创建角色");
  const credentialChecks = await current.page.evaluate(async () => {
    const result = await window.miraDesktop.invoke({ method: "settings.read", payload: {} });
    const { models, epoch, generation } = result.payload;
    if (!Array.isArray(models) || typeof epoch !== "string" || typeof generation !== "number") throw new Error("设置快照无效");
    const saved = models.find(model => model.model === "onboarding-qa");
    if (!saved || typeof saved.id !== "string") throw new Error("找不到测试模型");
    const request = { id: saved.id, expected_epoch: epoch, expected_generation: generation };
    const raw = await window.miraDesktop.readModelCredential(request);
    return { reference: raw === "${SHIORI_QA_TEST_KEY}", redacted: !JSON.stringify(result.payload).includes("SHIORI_QA_TEST_KEY") };
  });
  assert.deepEqual(credentialChecks, { reference: true, redacted: true });
  await current.app.close();
  current = await launch();
  await reveal(current.page, "创建角色");
  // Stub only the OS dialog selection; image import, capabilities, and backend persistence are real.
  await current.app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, resolve("assets/shiori-app-icon.png"));
  await current.page.getByRole("button", { name: "上传头像" }).click();
  await current.page.getByAltText("角色头像预览").waitFor();
  await current.page.getByTestId("new-role-name").fill("新手引导验证");
  await current.page.getByRole("textbox", { name: "角色设定", exact: true }).fill("安静、细心，回答简洁。");
  await current.page.getByRole("button", { name: "创建角色", exact: true }).click();
  await reveal(current.page, "新手引导验证");
  await current.app.close();
  current = await launch();
  await reveal(current.page, "新手引导验证");
  const avatar = current.page.getByAltText("新手引导验证");
  await avatar.waitFor();
  assert.ok(await avatar.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0));
  await current.page.screenshot({ path: resolve(output, "electron-workspace.png") });
  await current.page.getByRole("button", { name: "进入 Shiori", exact: true }).click();
  await current.page.locator(".app-frame").waitFor();
  await current.app.close();
  current = await launch();
  // A shell can mount before startup settles. Exercise it and wait for the persisted role from the bridge.
  const navigation = current.page.getByRole("navigation", { name: "主导航" });
  await navigation.getByRole("button", { name: "角色", exact: true }).click();
  await current.page.getByTestId("role-workspace-role-list").getByRole("button", { name: /新手引导验证/ }).waitFor();
  assert.equal(await current.page.getByTestId("onboarding-page").count(), 0);
  console.log("PASS: real Electron and Python bridge, skip/reload, four relaunches, model registration, avatar import, role creation, workspace entry, completed restart");
} finally { await current.app.close(); }
