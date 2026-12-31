import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { BridgeEvent } from "@yinfengwindy/shiori-sdk/contract";
import type { DesktopApi, LocalAssetTransport } from "./bridge/shared";
import { PreloadLocalAssetCache } from "./assets/preloadLocalAssetCache";
import { notificationChannels } from "./notifications/contract";
import { createDesktopEventSubscription } from "./bridge/desktopEventSubscription";

/** Runs the actual preload with a mocked Electron boundary, without launching a desktop. */
async function loadPreload(
  invoke: (channel: string, options: unknown) => Promise<unknown>,
  ipcEvents = new EventEmitter(),
  getPathForFile: (file: File) => string = () => "",
) {
  const source = await readFile(new URL("./preload.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exposed: { api?: DesktopApi } = {};
  const constantModules = new Set(["./assets/localAssetContract.js", "./surface/host.js", "./surface/ipc.js", "./plugins/ipc.js", "./tray/ipc.js"]);
  runInNewContext(compiled.outputText, {
    exports: {}, window: { addEventListener: () => {} },
    require: (name: string) => {
      if (name === "electron") return { ipcRenderer: {
        invoke,
        send: ipcEvents.emit.bind(ipcEvents),
        on: ipcEvents.on.bind(ipcEvents),
        off: ipcEvents.off.bind(ipcEvents),
      }, contextBridge: {
        exposeInMainWorld: (_name: string, api: DesktopApi) => { exposed.api = api; },
      }, webUtils: { getPathForFile } };
      if (name === "./assets/preloadLocalAssetCache.js") return { PreloadLocalAssetCache };
      if (name === "./bridge/desktopEventSubscription.js") return { createDesktopEventSubscription };
      if (name === "./notifications/contract.js") return { notificationChannels };
      if (constantModules.has(name)) return {};
      throw new Error(`unexpected preload import: ${name}`);
    },
  });
  assert.ok(exposed.api);
  return exposed.api;
}

test("preload exposes generic staged file selection without granting archive media URLs", async () => {
  const calls: unknown[] = [];
  let result: string[] = ["/private/archive.zip"];
  const api = await loadPreload(async (channel, options) => { calls.push({ channel, options }); return result; });
  const options = { namespace: "sample", maxFileBytes: 1024, filters: [{ name: "Archives", extensions: ["zip"] }] };
  assert.deepEqual(await api.pickFiles(options), result);
  assert.deepEqual(calls, [{ channel: "desktop:pick-files", options }]);
  assert.equal("pickPetPackage" in api, false);
  assert.notEqual(api.localAssetUrl(result[0]), result[0]);
  result = [];
  assert.deepEqual(await api.pickFiles(options), []);
  const failing = await loadPreload(async () => { throw new Error("copy failed"); });
  await assert.rejects(failing.pickFiles(options), /copy failed/);
});

test("preload retires raw settings helpers and retains the ordinary structured request transport", async () => {
  const response = { id: "safe", type: "response", method: "settings.read", error: null, payload: { models: [], epoch: "epoch", generation: 1 } };
  const api = await loadPreload(async (channel) => {
    assert.equal(channel, "desktop:invoke");
    return { value: response, assets: [] };
  });
  assert.equal("readSettings" in api, false);
  assert.equal("saveSettings" in api, false);
  assert.equal(await api.invoke({ method: "settings.read", payload: {} }), response);
});

test("preload extracts actual File paths and caches only the main process imported image grants", async () => {
  const file = new File(["image"], "photo.png");
  const staged = "D:/workspace/imports/photo.png";
  const url = "shiori-asset://local/photo-token";
  const calls: { channel: string; options: unknown }[] = [];
  const api = await loadPreload(async (channel, options) => {
    calls.push({ channel, options });
    return { value: [staged], assets: [{ path: staged, url, kind: "image" }] };
  }, new EventEmitter(), (received) => { assert.equal(received, file); return "D:/original/photo.png"; });
  assert.deepEqual(await api.importChatImages([file]), [staged]);
  assert.equal(calls[0].channel, "desktop:import-chat-images");
  assert.deepEqual(Array.from(calls[0].options as string[]), ["D:/original/photo.png"]);
  assert.equal(api.localAssetUrl(staged), url);
  assert.notEqual(api.localAssetUrl("D:/original/photo.png"), url);
});

test("preload rejects generated or forged Files before IPC and propagates failed imports", async () => {
  let imports = 0;
  const generated = await loadPreload(async () => { imports += 1; });
  await assert.rejects(generated.importChatImages([new File(["data"], "generated.png")]), /本地图片/);
  const forged = await loadPreload(async () => { imports += 1; }, new EventEmitter(), () => { throw new TypeError("not a File"); });
  await assert.rejects(forged.importChatImages([{} as File]), /not a File/);
  assert.equal(imports, 0);
  const rejected = await loadPreload(async () => { throw new Error("size limit"); }, new EventEmitter(), () => "D:/large.png");
  await assert.rejects(rejected.importChatImages([new File([], "large.png")]), /size limit/);
  assert.match(rejected.localAssetUrl("D:/large.png"), /unavailable/);
});

test("preload forwards original-path and directory picks without granting media URLs", async () => {
  const calls: unknown[] = [];
  let result: unknown = ["D:/packs/runtime.7z"];
  const api = await loadPreload(async (channel, options) => { calls.push({ channel, options }); return result; });
  const options = { maxFileBytes: 1024, filters: [{ name: "Archives", extensions: ["7z"] }] };
  assert.deepEqual(await api.pickFilePaths(options), ["D:/packs/runtime.7z"]);
  assert.equal(api.localAssetUrl("D:/packs/runtime.7z"), api.localAssetUrl("D:/never-granted.png"));
  result = null;
  assert.equal(await api.pickDirectory(), null);
  assert.deepEqual(calls, [
    { channel: "desktop:pick-file-paths", options },
    { channel: "desktop:pick-directory", options: undefined },
  ]);
});

test("preload exposes only the resource ID to the native save channel", async () => {
  const calls: unknown[] = [];
  const api = await loadPreload(async (channel, options) => { calls.push({ channel, options }); return { status: "cancelled" }; });
  assert.deepEqual(await api.clientFiles.save("snapshot"), { status: "cancelled" });
  assert.deepEqual(calls, [{ channel: "desktop:client-resource-save", options: "snapshot" }]);
});

test("preload reads and acknowledges retained notification targets and removes click listeners", async () => {
  const calls: unknown[] = [];
  const scope = { roleId: "mira", sessionKey: "role:mira" };
  const target = { id: 5, ...scope, instanceId: "local", generation: "a", messageId: "msg" };
  const ipcEvents = new EventEmitter();
  const api = await loadPreload(async (channel, options) => {
    calls.push({ channel, options });
    return channel === notificationChannels.pending ? target : undefined;
  }, ipcEvents);
  const views: unknown[] = [];
  ipcEvents.on(notificationChannels.viewing, (view) => views.push(view));
  api.notifications.setViewing(scope);
  api.notifications.setViewing(null);
  assert.deepEqual(views, [scope, null]);
  assert.equal(await api.notifications.getPending(), target);
  await api.notifications.acknowledge(target.id);
  let clicked = 0;
  const unsubscribe = api.notifications.onClicked(() => { clicked += 1; });
  ipcEvents.emit(notificationChannels.clicked);
  assert.equal(clicked, 1);
  unsubscribe();
  assert.equal(ipcEvents.listenerCount(notificationChannels.clicked), 0);
  assert.deepEqual(calls, [
    { channel: notificationChannels.pending, options: undefined },
    { channel: notificationChannels.acknowledge, options: 5 },
  ]);
});

test("preload shares one IPC listener across 32 subscriptions without listener warnings", async (t) => {
  const ipcEvents = new EventEmitter();
  const api = await loadPreload(async () => undefined, ipcEvents);
  const warnings: Error[] = [];
  const onWarning = (warning: Error) => { warnings.push(warning); };
  process.on("warning", onWarning);
  t.after(() => process.off("warning", onWarning));

  const unsubscribe = Array.from({ length: 32 }, () => api.onEvent(() => {}));
  t.after(() => unsubscribe.forEach((release) => release()));
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(warnings.filter((warning) => warning.name === "MaxListenersExceededWarning"), []);
  assert.equal(ipcEvents.listenerCount("desktop:event"), 1);
  unsubscribe.forEach((release) => release());
  assert.equal(ipcEvents.listenerCount("desktop:event"), 0);
});

test("preload consumes each event transport once and exposes its asset to every subscriber", async (t) => {
  const consume = t.mock.method(PreloadLocalAssetCache.prototype, "consume");
  const ipcEvents = new EventEmitter();
  const api = await loadPreload(async () => undefined, ipcEvents);
  const path = "C:\\workspace\\avatar.png";
  const url = "shiori-asset://local/avatar-token";
  const transport: LocalAssetTransport<BridgeEvent> = {
    value: { id: "asset-event", type: "event", method: "role.updated", payload: { path } },
    assets: [{ path, url, kind: "image" }],
  };
  const received: BridgeEvent[] = [];
  const listener = (event: BridgeEvent) => {
    received.push(event);
    assert.equal(api.localAssetUrl(path), url);
  };
  const unsubscribe = Array.from({ length: 3 }, () => api.onEvent(listener));
  ipcEvents.emit("desktop:event", {}, transport);

  assert.equal(consume.mock.callCount(), 1);
  assert.equal(received.length, 3);
  received.forEach((event) => assert.equal(event, transport.value));
  unsubscribe.forEach((release) => release());
});
