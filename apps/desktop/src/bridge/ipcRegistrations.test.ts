import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, realpath, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { EventEmitter } from "node:events";
import type { BrowserWindow, WebContents } from "electron";
import { PluginUiResources } from "../plugins/uiResources.js";
import { LocalAssetRegistry, maxLocalAssetBytes } from "../assets/localAssetRegistry.js";
import type { LocalAssetTransport } from "./shared.js";
import {
  registerDesktopIpcHandlers,
  type DesktopIpcHost,
  type RegisterDesktopIpcOptions,
} from "./ipcRegistrations.js";

type WindowCall = { window: string; method: string };

/** A window double that records which window each handler acted on. */
class FakeWindow {
  private static nextId = 1;
  readonly webContents = Object.assign(new EventEmitter(), { id: FakeWindow.nextId++, mainFrame: {} }) as unknown as WebContents;
  constructor(readonly label: string, private readonly calls: WindowCall[], private readonly maximized = false) {}
  minimize() { this.calls.push({ window: this.label, method: "minimize" }); }
  maximize() { this.calls.push({ window: this.label, method: "maximize" }); }
  unmaximize() { this.calls.push({ window: this.label, method: "unmaximize" }); }
  close() { this.calls.push({ window: this.label, method: "close" }); }
  isMaximized() { return this.maximized; }
  isVisible() { return true; }
  asBrowserWindow() { return this as unknown as BrowserWindow; }
}

function setup(overrides: {
  surfaceWindowLabel?: string;
  invoke?: RegisterDesktopIpcOptions["bridge"]["invoke"];
  showOpenDialog?: DesktopIpcHost["showOpenDialog"];
  showSaveDialog?: DesktopIpcHost["showSaveDialog"];
  pluginUiResources?: PluginUiResources;
  localAssetImportsRoot?: string;
  localAssets?: LocalAssetRegistry;
} = {}) {
  const windowCalls: WindowCall[] = [];
  const externalOpened: string[] = [];
  let relaunches = 0;
  const handlers = new Map<string, (event: never, ...args: never[]) => unknown>();
  const listeners = new Map<string, (event: never, ...args: never[]) => void>();

  const main = new FakeWindow("main", windowCalls, true);
  const other = new FakeWindow("other", windowCalls);
  const pet = new FakeWindow("pet", windowCalls);
  const bySender = new Map<WebContents, FakeWindow>([
    [main.webContents, main],
    [other.webContents, other],
    [pet.webContents, pet],
  ]);
  const surfaceWindowLabel = overrides.surfaceWindowLabel ?? "pet";

  const host = {
    handle: (channel: string, listener: unknown) => {
      handlers.set(channel, listener as (event: never, ...args: never[]) => unknown);
    },
    on: (channel: string, listener: unknown) => {
      listeners.set(channel, listener as (event: never, ...args: never[]) => void);
    },
    windowFromWebContents: (sender: WebContents) => bySender.get(sender)?.asBrowserWindow() ?? null,
    showOpenDialog: overrides.showOpenDialog ?? (async () => ({ canceled: true, filePaths: [] })),
    showSaveDialog: overrides.showSaveDialog ?? (async () => ({ canceled: true, filePath: "" })),
    openExternal: async (url: string) => { externalOpened.push(url); },
    logDiagnostic: () => undefined,
    openDiagnosticsFolder: async () => { externalOpened.push("diagnostics"); },
    dragFileIcon: "drag-icon.png",
  } as unknown as DesktopIpcHost;

  // Since #181-C there is no pet object in this process: the boundary takes a
  // window predicate and a command sink, both supplied by `main.ts`.
  const isSurfaceWindow = (window: BrowserWindow | null) =>
    Boolean(window) && (window as unknown as FakeWindow).label === surfaceWindowLabel;


  registerDesktopIpcHandlers(host, {
    isMainWindowSender: (sender: WebContents) => main.webContents === sender,
    pluginUiResources: overrides.pluginUiResources,
    bridge: Object.assign(new EventEmitter(), {
      invoke: overrides.invoke ?? (async () => ({ payload: {} })),
      isRunning: () => true,
      getLastError: () => null,
      restart: async () => undefined,
    }),
    localAssets: overrides.localAssets ?? {
      grantTrustedPayload: () => [],
      grantPath: () => null,
      resolveReference: () => null,
    },
    localAssetImportsRoot: overrides.localAssetImportsRoot ?? "imports",
    openLocalAttachment: async () => ({ ok: true }),
    isSurfaceWindow,
    relaunchApp: () => { relaunches += 1; },
  } as unknown as RegisterDesktopIpcOptions);

  return {
    windows: { main, other, pet },
    windowCalls,
    externalOpened,
    get relaunches() { return relaunches; },
    channels: { handled: [...handlers.keys()], listened: [...listeners.keys()] },
    async invokeHandler(channel: string, sender: WebContents, ...args: unknown[]) {
      const handler = handlers.get(channel);
      assert.ok(handler, `${channel} should be registered as an invoke handler`);
      return await (handler as (event: unknown, ...rest: unknown[]) => unknown)({ sender, senderFrame: sender.mainFrame }, ...args);
    },
    async invokeFromSubframe(channel: string, sender: WebContents, request: unknown) {
      const handler = handlers.get(channel)!;
      return (handler as (event: unknown, request: unknown) => unknown)({ sender, senderFrame: {} }, request);
    },
    sendMessage(channel: string, sender: WebContents, ...args: unknown[]) {
      const listener = listeners.get(channel);
      assert.ok(listener, `${channel} should be registered as a message listener`);
      (listener as (event: unknown, ...rest: unknown[]) => void)({ sender }, ...args);
    },
  };
}

describe("desktop ipc window boundaries", () => {
  it("returns one credential only to the main window top frame through its dedicated channel", async () => {
    const calls: string[] = [];
    const ipc = setup({ invoke: async ({ method }) => {
      calls.push(method);
      return { id: "one", type: "response", method, error: null, payload: { credential: "synthetic-value" } };
    } });
    const channel = "desktop:model-credential", method = "models.credential.readLocal";
    const request = { id: "model", expected_epoch: "epoch", expected_generation: 1 };
    const { main, other, pet } = ipc.windows;
    for (const window of [other, pet]) await assert.rejects(ipc.invokeHandler(channel, window.webContents, request), /仅桌面主窗口/);
    await assert.rejects(ipc.invokeFromSubframe(channel, main.webContents, request), /仅桌面主窗口/);
    await assert.rejects(ipc.invokeHandler("desktop:invoke", main.webContents, { method, payload: request }), /专用设置接口/);
    await assert.rejects(ipc.invokeHandler(channel, main.webContents, { ...request, id: ["one", "two"] }), /参数无效/);
    assert.equal(await ipc.invokeHandler(channel, main.webContents, request), "synthetic-value");
    assert.deepEqual(calls, [method]);
  });

  it("renderer configuration access cannot bypass the safe API while plugin-scoped managed status remains available", async () => {
    const forwarded: string[] = [];
    const ipc = setup({ invoke: async ({ method }) => {
      forwarded.push(method);
      return { id: "reply", type: "response", method, error: null, payload: { installed: true, mode: "managed" } };
    } });
    const sender = ipc.windows.main.webContents;
    assert.equal(ipc.channels.handled.includes("desktop:settings-read"), false);
    assert.equal(ipc.channels.handled.includes("desktop:settings-save"), false);
    await assert.rejects(ipc.invokeHandler("desktop:invoke", sender, { method: "runtime.status", payload: {} }), /结构化设置/);
    await assert.rejects(ipc.invokeHandler("desktop:invoke", sender, { method: "runtime.apply", payload: { config_toml: "private" } }), /结构化设置/);
    await assert.rejects(ipc.invokeHandler("desktop:invoke", sender, { method: " runtime.status", payload: {} }), /请求方法无效/);
    await assert.rejects(ipc.invokeHandler("desktop:invoke", sender, { method: "runtime.apply\t", payload: { config_toml: "private" } }), /请求方法无效/);
    assert.equal(forwarded.length, 0);
    const response = await ipc.invokeHandler("desktop:invoke", sender, {
      method: "sensevoice_asr.runtime.status", payload: { __plugin_context: { plugin_id: "sensevoice_asr", generation: "generation", owner: "owner" } },
    });
    assert.deepEqual(response, { value: { id: "reply", type: "response", method: "sensevoice_asr.runtime.status", error: null, payload: { installed: true, mode: "managed" } }, assets: [] });
  });

  it("native role preparation stages the selected bytes under the exact draft context and refuses ambiguous targets", async () => {
    const root = await mkdtemp(join(tmpdir(), "shiori-role-preparation-"));
    try {
      const source = join(root, "portrait.png"), imports = join(root, "imports");
      await writeFile(source, "picked bytes"); await mkdir(imports);
      let submitted = 0;
      const ipc = setup({ localAssetImportsRoot: imports, showOpenDialog: async () => ({ canceled: false, filePaths: [source] }),
        invoke: async ({ method, payload }) => {
          if (method === "files.policy") return { id: "policy", type: "response", method, error: null, payload: { purpose: "role_asset", extensions: ["png"], mime_types: ["image/png"], max_file_bytes: 32 * 1024 * 1024, max_count: 8, max_image_pixels: 40000000 } };
          assert.equal(method, "files.importLocal");
          assert.deepEqual(payload?.context, { purpose: "role_asset", roleDraftId: "role-draft-1" });
          assert.equal(payload?.name, "portrait.png");
          assert.ok(typeof payload?.source === "string");
          assert.notEqual(payload.source, source);
          assert.equal(dirname(payload.source), await realpath(join(imports, "client-files")));
          assert.equal(await readFile(payload.source, "utf8"), "picked bytes"); submitted++;
          return { id: "prepared", type: "response", method, error: null, payload: { attachment_id: "prepared-avatar", purpose: "role_asset", expires_at: "later", resource: {
            id: "avatar-ref", name: "portrait.png", kind: "image", mime_type: "image/png", size_bytes: 12,
            version: "1", source_id: null, availability: "available", url: "shiori-asset://resource/avatar-ref",
          } } };
        },
      });
      const selected = await ipc.invokeHandler("desktop:client-files-select", ipc.windows.main.webContents, "role_asset");
      assert.ok(Array.isArray(selected)); assert.equal(selected.length, 1); assert.ok(typeof selected[0].id === "string");
      await assert.rejects(ipc.invokeHandler("desktop:client-files-prepare", ipc.windows.main.webContents,
        { id: selected[0].id, context: { purpose: "role_asset", roleId: "existing", roleDraftId: "role-draft-1" } }), /参数无效/);
      await assert.rejects(ipc.invokeHandler("desktop:client-files-prepare", ipc.windows.other.webContents,
        { id: selected[0].id, context: { purpose: "role_asset", roleDraftId: "role-draft-1" } }), /失效/);
      await ipc.invokeHandler("desktop:client-files-prepare", ipc.windows.main.webContents,
        { id: selected[0].id, context: { purpose: "role_asset", roleDraftId: "role-draft-1" } });
      assert.equal(submitted, 1);
      await ipc.invokeHandler("desktop:client-files-release", ipc.windows.main.webContents, selected[0].id);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it("imports dropped images into trusted staging and deduplicates picker and drop identities", async () => {
    const root = await mkdtemp(join(tmpdir(), "shiori-image-drop-"));
    try {
      const source = join(root, "photo.png");
      const imports = join(root, "imports");
      await writeFile(source, "image-data", "utf8");
      await mkdir(imports);
      const localAssets = new LocalAssetRegistry();
      localAssets.addTrustedRoot(imports);
      const ipc = setup({ localAssets, localAssetImportsRoot: imports,
        showOpenDialog: async () => ({ canceled: false, filePaths: [source] }),
      });
      const dropped = await ipc.invokeHandler("desktop:import-chat-images", ipc.windows.main.webContents, [source]) as LocalAssetTransport<string[]>;
      const picked = await ipc.invokeHandler("desktop:pick-chat-attachments", ipc.windows.main.webContents) as LocalAssetTransport<string[]>;
      assert.deepEqual(dropped, picked);
      assert.notEqual(dropped.value[0], source);
      assert.equal(await readFile(dropped.value[0], "utf8"), "image-data");
      assert.equal(dropped.assets[0].kind, "image");
      assert.equal(localAssets.resolveReference(dropped.assets[0].url)?.canonicalPath, await realpath(dropped.value[0]));
      assert.equal(localAssets.resolveReference(source), null);
      await rm(source);
      assert.equal(await readFile(dropped.value[0], "utf8"), "image-data");
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("rejects surface windows, invalid paths, unsupported formats, directories and oversized dropped images", async () => {
    const root = await mkdtemp(join(tmpdir(), "shiori-rejected-drop-"));
    try {
      const imports = join(root, "imports");
      const ipc = setup({ localAssetImportsRoot: imports });
      const channel = "desktop:import-chat-images";
      await assert.rejects(ipc.invokeHandler(channel, ipc.windows.pet.webContents, []), /主窗口/);
      await assert.rejects(ipc.invokeHandler(channel, {} as WebContents, []), /主窗口/);
      for (const paths of [null, "photo.png", [42], ["relative.png"], ["https://example.org/photo.png"], [join(root, "note.txt")], [join(root, "sound.wav")]]) {
        await assert.rejects(ipc.invokeHandler(channel, ipc.windows.main.webContents, paths), /仅支持本地/);
      }
      const directory = join(root, "directory.png");
      await mkdir(directory);
      for (const path of [directory, join(root, "missing.png")]) {
        await assert.rejects(ipc.invokeHandler(channel, ipc.windows.main.webContents, [path]), /unsupported local asset/);
      }
      const large = join(root, "large.png");
      await writeFile(large, "");
      await truncate(large, maxLocalAssetBytes + 1);
      await assert.rejects(ipc.invokeHandler(channel, ipc.windows.main.webContents, [large]), /size limit/);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it("saves resources only from main windows and blocks overlapping native dialogs", async () => {
    const root = await mkdtemp(join(tmpdir(), "shiori-native-dialog-"));
    try {
      const source = join(root, "card.charx"); await writeFile(source, "card");
      const info = await stat(source, { bigint: true });
      let finish!: () => void;
      const waiting = new Promise<void>(resolve => { finish = resolve; });
      const owners: BrowserWindow[] = [];
      const ipc = setup({
        invoke: async ({ method, payload }) => {
          assert.equal(method, "resources.resolveLocal"); assert.equal(payload?.ref, "export-resource");
          return { id: "resolved", type: "response", method, error: null, payload: { path: source, canonical_path: await realpath(source), name: "card.charx", mime_type: "application/zip",
            size_bytes: 4, version: "1", device: info.dev.toString(), inode: info.ino.toString(), read_limit_bytes: 50 * 1024 * 1024 } };
        },
        showSaveDialog: async window => { owners.push(window); await waiting; return { canceled: true, filePath: "" }; },
      });
      await assert.rejects(ipc.invokeHandler("desktop:client-resource-save", ipc.windows.pet.webContents, "export-resource"), /主窗口/);
      const pending = ipc.invokeHandler("desktop:client-resource-save", ipc.windows.main.webContents, "export-resource");
      await assert.rejects(ipc.invokeHandler("desktop:client-resource-save", ipc.windows.main.webContents, "export-resource"), /正在保存/);
      finish(); assert.deepEqual(await pending, { status: "cancelled" });
      assert.deepEqual(owners, [ipc.windows.main]);
      assert.deepEqual(await ipc.invokeHandler("desktop:client-resource-save", ipc.windows.main.webContents, "export-resource"), { status: "cancelled" });
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  it("rejects noncanonical methods before main-only file guards while ordinary business remains available", async () => {
    const ipc = setup({ invoke: async ({ method }) => {
      assert.equal(method, "roles.list", "private file methods must never reach the bridge");
      return { id: "roles", type: "response", method, error: null, payload: { roles: [] } };
    } });
    for (const method of ["files.importLocal", "resources.resolveLocal", "resources.borrowLocal", "resources.releaseLocal"]) {
      await assert.rejects(ipc.invokeHandler("desktop:invoke", ipc.windows.main.webContents, { method, payload: { ref: "resource", lease_id: "lease", expected_epoch: "epoch" } }), /仅限原生文件适配器/);
      await assert.rejects(ipc.invokeHandler("desktop:invoke", ipc.windows.main.webContents, { method: ` ${method}\n`, payload: {} }), /请求方法无效/);
    }
    for (const method of [null, "", " ", 1]) {
      await assert.rejects(ipc.invokeHandler("desktop:invoke", ipc.windows.main.webContents, { method, payload: {} }), /请求方法无效/);
    }
    assert.deepEqual(await ipc.invokeHandler("desktop:invoke", ipc.windows.main.webContents, { method: "roles.list", payload: {} }), {
      value: { id: "roles", type: "response", method: "roles.list", error: null, payload: { roles: [] } }, assets: [],
    });
  });
  it("relaunches the app for the main window but refuses the pet surface", async () => {
    const ipc = setup();

    assert.equal(await ipc.invokeHandler("desktop:app-relaunch", ipc.windows.pet.webContents), false);
    assert.equal(ipc.relaunches, 0);
    assert.equal(await ipc.invokeHandler("desktop:app-relaunch", ipc.windows.main.webContents), true);
    assert.equal(ipc.relaunches, 1);
  });

  it("controls the window that sent the request, not an arbitrary one", async () => {
    const ipc = setup();

    await ipc.invokeHandler("desktop:window-control", ipc.windows.other.webContents, "minimize");

    assert.deepEqual(ipc.windowCalls, [{ window: "other", method: "minimize" }]);
  });

  it("unmaximizes only when the requesting window is already maximized", async () => {
    const ipc = setup();

    await ipc.invokeHandler("desktop:window-control", ipc.windows.main.webContents, "toggleMaximize");
    await ipc.invokeHandler("desktop:window-control", ipc.windows.other.webContents, "toggleMaximize");

    assert.deepEqual(ipc.windowCalls, [
      { window: "main", method: "unmaximize" },
      { window: "other", method: "maximize" },
    ]);
  });

  it("reports the state of the requesting window", async () => {
    const ipc = setup();

    const mainState = await ipc.invokeHandler("desktop:window-state", ipc.windows.main.webContents);
    const otherState = await ipc.invokeHandler("desktop:window-state", ipc.windows.other.webContents);

    assert.deepEqual(mainState, { isMaximized: true, isVisible: true });
    assert.deepEqual(otherState, { isMaximized: false, isVisible: true });
  });

  it("reports a closed window as neither maximized nor visible", async () => {
    const ipc = setup();

    const state = await ipc.invokeHandler("desktop:window-state", {} as WebContents);

    assert.deepEqual(state, { isMaximized: false, isVisible: false });
  });
});

it("attaches granted UI URLs to the same roster and serializes admission across windows", async () => {
  const events: string[] = [];
  let unblock!: () => void;
  const gate = new Promise<void>((resolve) => { unblock = resolve; });
  let started!: () => void;
  const admitting = new Promise<void>((resolve) => { started = resolve; });
  let reads = 0;
  const frontend = { pluginId: "demo", exports: ["ui" as const, "background" as const], entry: "shiori-plugin://plugin/token/frontend.mjs", css: [], activationToken: "activation-token-1" };
  class GatedResources extends PluginUiResources {
    override async admit(rows: unknown) {
      events.push(`admit ${reads}`);
      assert.deepEqual(rows, [{ id: "demo", revision: reads }]);
      if (reads === 1) { started(); await gate; }
      return [frontend];
    }
  }
  const ipc = setup({
    pluginUiResources: new GatedResources("unused"),
    invoke: async ({ method }) => {
      reads += 1;
      events.push(`read ${reads}`);
      return { id: "request", type: "response", method, error: null, payload: { plugins: [{ id: "demo", revision: reads }] } };
    },
  });
  const first = ipc.invokeHandler("desktop:invoke", ipc.windows.main.webContents, { method: "plugins.list", payload: {} });
  await admitting;
  const second = ipc.invokeHandler("desktop:invoke", ipc.windows.other.webContents, { method: "plugins.list", payload: {} });
  assert.equal(reads, 1);
  unblock();
  const [result] = await Promise.all([first, second]);
  assert.deepEqual(events, ["read 1", "admit 1", "read 2", "admit 2"]);
  assert.deepEqual(result, { assets: [], value: { id: "request", type: "response", method: "plugins.list", error: null, payload: { plugins: [{
    id: "demo", revision: 1,
    frontend_grant: frontend,
  }] } } });
});

it("notifies onPluginDeactivated for exactly the plugin ids a fresh roster dropped (#262)", async () => {
  const deactivated: string[] = [];
  let roster: Array<{ id: string; enabled: boolean; state: string }> = [
    { id: "alpha", enabled: true, state: "ACTIVE" },
    { id: "beta", enabled: true, state: "ACTIVE" },
  ];
  const handlers = new Map<string, (event: never, ...args: never[]) => unknown>();
  const host = {
    handle: (channel: string, listener: unknown) => { handlers.set(channel, listener as (event: never, ...args: never[]) => unknown); },
    on: () => undefined,
    windowFromWebContents: () => null,
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    openExternal: async () => undefined,
    logDiagnostic: () => undefined,
    dragFileIcon: "drag-icon.png",
  } as unknown as DesktopIpcHost;
  registerDesktopIpcHandlers(host, {
    bridge: Object.assign(new EventEmitter(), {
      invoke: async ({ method }: { method: string }) => ({ id: "request", type: "response", method, error: null, payload: { plugins: roster } }),
      isRunning: () => true, getLastError: () => null, restart: async () => undefined,
    }),
    localAssets: { grantTrustedPayload: () => [], grantPath: () => null, resolveReference: () => null },
    localAssetImportsRoot: "imports",
    openLocalAttachment: async () => ({ ok: true }),
    isSurfaceWindow: () => false,
    onPluginDeactivated: (pluginId: string) => deactivated.push(pluginId),
  } as unknown as RegisterDesktopIpcOptions);
  const invokeHandler = handlers.get("desktop:invoke") as (event: unknown, ...args: unknown[]) => unknown;

  await invokeHandler({ sender: {} }, { method: "plugins.list", payload: {} });
  assert.deepEqual(deactivated, []);

  // beta disabled, alpha still ACTIVE.
  roster = [
    { id: "alpha", enabled: true, state: "ACTIVE" },
    { id: "beta", enabled: false, state: "DISABLED" },
  ];
  await invokeHandler({ sender: {} }, { method: "plugins.list", payload: {} });
  assert.deepEqual(deactivated, ["beta"]);

  // alpha rolled back by an activation-report failure (#262); beta stays disabled.
  roster = [
    { id: "alpha", enabled: true, state: "FAILED" },
    { id: "beta", enabled: false, state: "DISABLED" },
  ];
  await invokeHandler({ sender: {} }, { method: "plugins.list", payload: {} });
  assert.deepEqual(deactivated, ["beta", "alpha"]);

  // A repeated identical roster must not re-fire for a plugin already gone.
  await invokeHandler({ sender: {} }, { method: "plugins.list", payload: {} });
  assert.deepEqual(deactivated, ["beta", "alpha"]);
});

describe("desktop ipc permission boundaries", () => {
  it("exposes no observation-specific bubble channel", () => {
    const ipc = setup();
    assert.deepEqual([...ipc.channels.handled, ...ipc.channels.listened]
      .filter((channel) => channel.includes("observation")), []);
  });

  it("keeps no pet-specific window channels of its own", () => {
    const ipc = setup();
    const petChannels = [...ipc.channels.handled, ...ipc.channels.listened]
      .filter((channel) => channel.startsWith("desktop:pet-"));

    // Since #181-B the pet's window is a plugin surface: its ready handshake,
    // bubble sizing, drag, double click and context menu arrive on the generic
    // DesktopSurface channels and are attributed there by window identity.
    // What is left here is the pet's *domain* plumbing, not its window.
    assert.deepEqual(petChannels.sort(), []);
  });

  it("routes external links through the shared policy before reaching the shell", async () => {
    const ipc = setup();

    const blocked = await ipc.invokeHandler("desktop:open-external", ipc.windows.main.webContents, {
      url: "javascript:alert(1)",
    });
    assert.deepEqual(blocked, { ok: false, error: "external link protocol is not authorized" });
    assert.deepEqual(ipc.externalOpened, [], "a rejected link must never reach shell.openExternal");

    const allowed = await ipc.invokeHandler("desktop:open-external", ipc.windows.main.webContents, {
      url: "https://example.com/docs",
    });
    assert.deepEqual(allowed, { ok: true, error: null });
    assert.deepEqual(ipc.externalOpened, ["https://example.com/docs"]);
  });
});


describe("generic native file picker boundary", () => {
  it("exposes one generic picker and removes the pet-specific endpoint", () => {
    const ipc = setup();
    assert.ok(ipc.channels.handled.includes("desktop:pick-files"));
    assert.ok(!ipc.channels.handled.includes("desktop:pick-pet-package"));
  });
});


it("generic picker IPC forwards validated dialog options and returns cancellation without a media transport", async () => {
  const dialogs: unknown[] = [];
  const ipc = setup({ showOpenDialog: async (options) => {
    dialogs.push(options); return { canceled: true, filePaths: ["/ignored.zip"] };
  } });
  const options = { namespace: "sample", maxFileBytes: 32, multiple: true,
    filters: [{ name: "Archives", extensions: ["zip"] }] };
  assert.deepEqual(await ipc.invokeHandler("desktop:pick-files", ipc.windows.main.webContents, options), []);
  assert.deepEqual(dialogs, [{ properties: ["openFile", "multiSelections"], filters: options.filters }]);
  await assert.rejects(ipc.invokeHandler("desktop:pick-files", ipc.windows.main.webContents, { ...options, source: "/secret.zip" }), /不支持/);
  assert.equal(dialogs.length, 1);
});

it("original-path and directory picker IPC return the user's choice without staging it under the imports root", async () => {
  const root = await mkdtemp(join(tmpdir(), "shiori-ipc-paths-"));
  try {
    const source = join(root, "runtime.7z"); await writeFile(source, "archive", "utf8");
    const imports = join(root, "imports");
    let answer = { canceled: false, filePaths: [source] };
    const ipc = setup({ localAssetImportsRoot: imports, showOpenDialog: async () => answer });
    const options = { maxFileBytes: 32, filters: [{ name: "Archives", extensions: ["7z"] }] };
    const sender = ipc.windows.main.webContents;
    assert.deepEqual(await ipc.invokeHandler("desktop:pick-file-paths", sender, options), [source]);
    await assert.rejects(access(imports), { code: "ENOENT" });
    await assert.rejects(ipc.invokeHandler("desktop:pick-file-paths", sender, { ...options, extensions: ["exe"] }), /不支持/);
    await assert.rejects(ipc.invokeHandler("desktop:pick-file-paths", sender, { ...options, filters: [{ name: "Text", extensions: ["txt"] }] }), /类型不受支持/);
    answer = { canceled: false, filePaths: [root] };
    assert.equal(await ipc.invokeHandler("desktop:pick-directory", sender), root);
    answer = { canceled: true, filePaths: [] };
    assert.deepEqual(await ipc.invokeHandler("desktop:pick-file-paths", sender, options), []);
    assert.equal(await ipc.invokeHandler("desktop:pick-directory", sender), null);
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("log-folder IPC only calls the fixed host action and ignores arbitrary paths", async () => {
  const ipc = setup();
  await ipc.invokeHandler("desktop:diagnostics-open-folder", ipc.windows.main.webContents, "C:/arbitrary");
  assert.deepEqual(ipc.externalOpened, ["diagnostics"]);
});
