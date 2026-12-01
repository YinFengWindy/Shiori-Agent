import { access, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveReleaseManifest } from "./release-manifest.mjs";

async function requireFile(path) {
  await access(path, constants.R_OK);
  const details = await stat(path);
  if (!details.isFile()) {
    throw new Error(`Expected packaged file at ${path}`);
  }
}

async function requireDirectory(path) {
  await access(path, constants.R_OK);
  const details = await stat(path);
  if (!details.isDirectory()) {
    throw new Error(`Expected packaged directory at ${path}`);
  }
}

/** Verifies the files and native module directory required by a packaged desktop app. */
export async function verifyPackagedDesktop(appOutDir) {
  const resources = join(appOutDir, "resources");
  await Promise.all([
    requireFile(join(resources, "app.asar")),
    requireFile(join(resources, "runtime", "shiori-runtime.exe")),
    requireFile(join(resources, "runtime", "_internal", "common_emojis.json")),
    requireFile(join(resources, "runtime", "_internal", "client-web", "index.html")),
    requireDirectory(join(resources, "runtime", "_internal", "client-web", "assets")),
    ...["agent-browser.exe", "chrome-win64/chrome.exe", "chrome-win64/ABOUT", "native-runtime.json", "LICENSE.agent-browser"]
      .map((name) => requireFile(join(resources, "runtime", "_internal", "native", "browser-use", name))),
    ...["cua-driver.exe", "cua-driver-uia.exe", "native-runtime.json", "LICENSE.cua-driver"]
      .map((name) => requireFile(join(resources, "runtime", "_internal", "native", "computer-use", name))),
    requireFile(join(resources, "config.example.toml")),
    requireFile(join(resources, "assets", "shiori-app-icon.ico")),
    requireDirectory(join(resources, "app.asar.unpacked", "node_modules", "uiohook-napi")),
  ]);
}

/** Electron-builder hook that fails packaging when the unpacked layout is incomplete. */
export default async function afterPack(context) {
  await verifyPackagedDesktop(context.appOutDir);
}

const invokedDirectly = process.argv[1] === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const appOutDir = process.argv[2]
    ? resolve(process.argv[2])
    : resolveReleaseManifest().unpackedOutput;
  await verifyPackagedDesktop(appOutDir);
}
