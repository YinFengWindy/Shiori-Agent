import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { verifyPackagedDesktop } from "./verify-packaged.mjs";

test("verifyPackagedDesktop accepts the required Windows release layout", async () => {
  const root = await mkdtemp(join(tmpdir(), "shiori-packaged-layout-"));
  try {
    const files = [
      "resources/app.asar",
      "resources/runtime/shiori-runtime.exe",
      "resources/runtime/_internal/common_emojis.json",
      "resources/runtime/_internal/client-web/index.html",
      "resources/runtime/_internal/client-web/assets/client.js",
      ...["agent-browser.exe", "chrome-win64/chrome.exe", "chrome-win64/ABOUT", "native-runtime.json", "LICENSE.agent-browser"]
        .map((name) => `resources/runtime/_internal/native/browser-use/${name}`),
      ...["cua-driver.exe", "cua-driver-uia.exe", "native-runtime.json", "LICENSE.cua-driver"]
        .map((name) => `resources/runtime/_internal/native/computer-use/${name}`),
      "resources/config.example.toml",
      "resources/assets/shiori-app-icon.ico",
      "resources/app.asar.unpacked/node_modules/uiohook-napi/prebuilds/win32-x64/uiohook-napi.node",
    ];
    for (const relativePath of files) {
      const path = join(root, relativePath);
      await mkdir(join(path, ".."), { recursive: true });
      await writeFile(path, "fixture");
    }

    await assert.doesNotReject(verifyPackagedDesktop(root));
    const clientIndex = join(root, "resources/runtime/_internal/client-web/index.html");
    await rm(clientIndex);
    await assert.rejects(verifyPackagedDesktop(root), /ENOENT/);
    await writeFile(clientIndex, "fixture");
    const driver = join(root, "resources/runtime/_internal/native/computer-use/cua-driver-uia.exe");
    await rm(driver);
    await assert.rejects(verifyPackagedDesktop(root), /ENOENT/);
    await writeFile(driver, "fixture");
    await rm(join(root, "resources/runtime/_internal/native/browser-use/agent-browser.exe"));
    await assert.rejects(verifyPackagedDesktop(root), /ENOENT/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
