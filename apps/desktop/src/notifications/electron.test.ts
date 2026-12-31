import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { test, type TestContext } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import type { BrowserWindow, IpcMain } from "electron";
import type { BridgeInvoker } from "../bridge/bridgeRequest.js";
import type { NotificationHead, NotificationPage } from "../bridge/clientResources.generated.js";
import { NotificationActivation, notificationActivationUrl } from "./activation.js";
import { notificationChannels } from "./contract.js";
import { DesktopMessageNotifications } from "./controller.js";
import type { createDesktopMessageNotifications } from "./electron.js";
import { notificationFeed } from "./feed.js";
import { NotificationStore } from "./store.js";
import { windowsNotificationIdentity } from "./windowsIdentity.js";
import { windowsToasts } from "./windowsNative.js";

/** Run real IPC listeners + generated decoder + disk checkpoint, never register or show a live toast. */
async function harness(t: TestContext) {
  const directory = mkdtempSync(path.join(tmpdir(), "shiori-alerts-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const identity = windowsNotificationIdentity({
    packaged: true, appPath: "C:\\Shiori", userDataPath: directory, executablePath: "C:\\Shiori\\Shiori.exe", iconPath: "C:\\icon.png",
  });
  const sessions: NotificationHead[] = ["a", "b"].map(role_id => ({
    role_id, session_key: `role:${role_id}`, generation: "gen", read_through_seq: -1, head_seq: -1, revision: 0,
  }));
  const posts: string[] = [];
  const logs: unknown[] = [];
  const sent: string[] = [];
  const state = { time: 1, focused: true, blocked: false, malformed: false, idle: "active" };
  const powerMonitor = Object.assign(new EventEmitter(), { getSystemIdleState: () => state.idle });
  const sender = Object.assign(new EventEmitter(), { mainFrame: {} });
  const window = Object.assign(new EventEmitter(), { webContents: sender, isDestroyed: () => false,
    isVisible: () => true, isFocused: () => state.focused, isMinimized: () => false });
  const bridge: BridgeInvoker & EventEmitter = Object.assign(new EventEmitter(), {
    async invoke({ method, payload }: Parameters<BridgeInvoker["invoke"]>[0]) {
      const frame = { id: "reply", type: "response" as const, method, error: null };
      if (method === "notifications.sync") return { ...frame, payload: { instance_id: "local", sessions: structuredClone(sessions) } };
      assert.equal(method, "notifications.page");
      const head = sessions.find(row => row.session_key === payload.session_key)!;
      assert.equal(head.generation, payload.generation);
      const rows: NotificationPage["items"] = Array.from({ length: head.head_seq + 1 }, (_, seq) => ({
        message_id: `${head.role_id}-${seq}`, seq, role_name: head.role_id,
        preview: `preview ${head.role_id}-${seq}`, kind: "text", avatar: null, image: null,
      }));
      return { ...frame, payload: {
        items: rows.filter(row => row.seq > Number(payload.after_seq)),
        active: rows.filter(row => Array.isArray(payload.active_ids) && payload.active_ids.includes(row.message_id)),
        read_through_seq: -1, scanned_through: state.malformed ? payload.after_seq : payload.through_seq,
      } };
    },
  });
  const ipcMain = new EventEmitter();
  const handlers = new Map<string, Parameters<IpcMain["handle"]>[1]>();
  const source = await readFile(new URL("./electron.ts", import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports = {} as { createDesktopMessageNotifications: typeof createDesktopMessageNotifications };
  runInNewContext(compiled.outputText, {
    exports, setInterval, clearInterval, Date: { now: () => state.time },
    require: (name: string) => {
      if (name === "electron") return {
        app: { getPath: () => directory }, shell: {}, powerMonitor,
        ipcMain: Object.assign(ipcMain, {
          handle: (channel: string, fn: Parameters<IpcMain["handle"]>[1]) => handlers.set(channel, fn),
          removeHandler: (channel: string) => handlers.delete(channel),
        }),
      };
      if (name === "../diagnostics.js") return { logDesktopDiagnostic: (payload: unknown) => logs.push(payload) };
      if (name === "node:path") return path;
      if (name === "../paths.js" || name === "../bridge/clientFiles.js") return {};
      if (name === "./controller.js") return { DesktopMessageNotifications };
      if (name === "./feed.js") return { notificationFeed };
      if (name === "./store.js") return { NotificationStore };
      if (name === "./contract.js") return { notificationChannels };
      if (name === "./windowsNative.js") return { windowsToasts: () => windowsToasts(identity, async () => assert.fail(), async task => {
        if (task.xml) posts.push(task.xml);
        return true;
      }) };
      if (name === "./windowsRegistration.js") return { registerWindowsNotifications: () => {
        if (state.blocked) throw new Error("registration denied");
      } };
      throw new Error(`unexpected import: ${name}`);
    },
  });
  const start = (url?: string) => {
    const activation = new NotificationActivation(identity.protocol, () => sent.push(notificationChannels.clicked));
    if (url) activation.handleArguments([url]);
    const controller = exports.createDesktopMessageNotifications({
      getWindow: () => window as unknown as BrowserWindow, windowsIdentity: identity, activation, bridge,
    });
    controller.watchWindow(window as unknown as BrowserWindow);
    activation.markReady();
    return controller;
  };
  let controller = start();
  t.after(() => controller.dispose());
  const event = { sender, senderFrame: sender.mainFrame };
  const emit = (method = "session.updated") => controller.handleEvent({ method });
  await emit("bridge.ready");
  return {
    state, sessions, emit, logs, sent, posts, powerMonitor, sender, window, ipcMain, event,
    view: (role: string | null, from = event) => ipcMain.emit(notificationChannels.viewing, from,
      role ? { roleId: role, sessionKey: `role:${role}` } : null),
    invoke: (channel: string, value?: unknown, from = event) =>
      handlers.get(channel)!(from as unknown as Parameters<Parameters<IpcMain["handle"]>[1]>[0], value),
    async restart(url: string) {
      controller.dispose();
      assert.equal(ipcMain.listenerCount(notificationChannels.viewing), 0);
      assert.equal(powerMonitor.listenerCount("resume"), 0);
      assert.equal(bridge.listenerCount("exit"), 0);
      controller = start(url);
      await emit("bridge.ready");
    },
  };
}

test("only a current main-frame lease for the visible unlocked conversation suppresses; reload, expiry and lock clear it", async t => {
  const h = await harness(t);
  const a = h.sessions[0]!;
  h.view("a");
  a.head_seq++;
  h.sessions[1]!.head_seq++;
  await h.emit();
  assert.equal(h.posts.length, 1);
  assert.match(h.posts[0]!, /preview b-0/);
  h.sender.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  h.view("a", { ...h.event, senderFrame: {} });
  a.head_seq++;
  await h.emit();
  h.view("a");
  h.state.time += 16_000;
  a.head_seq++;
  await h.emit();
  h.view("a");
  h.powerMonitor.emit("lock-screen");
  h.view("a");
  a.head_seq++;
  await h.emit();
  h.powerMonitor.emit("unlock-screen");
  h.view("a");
  h.state.focused = false;
  a.head_seq++;
  await h.emit();
  h.state.focused = true;
  h.view("a");
  h.view(null);
  a.head_seq++;
  await h.emit();
  assert.deepEqual(h.posts.map(xml => /preview (\w-\d+)/.exec(xml)?.[1]), ["b-0", "a-1", "a-2", "a-3", "a-4", "a-5"]);
  assert.deepEqual(h.logs, []);
});

test("a cold opaque click resolves the latest saved row only; subframes cannot inspect or consume navigation", async t => {
  const h = await harness(t);
  h.sessions[0]!.head_seq = 1;
  await h.emit();
  const url = /launch="([^"]+)"/.exec(h.posts[0]!)![1]!;
  assert.doesNotMatch(url, /role:|a-1|local|gen/);
  await h.restart(notificationActivationUrl("shiori-notification", "0".repeat(32)));
  assert.equal(await h.invoke(notificationChannels.pending), null);
  await h.restart(url);
  assert.deepEqual(h.sent, [notificationChannels.clicked]);
  assert.equal(h.posts.length, 1);
  const target = await h.invoke(notificationChannels.pending);
  assert.deepEqual(target, { id: 1, roleId: "a", instanceId: "local", sessionKey: "role:a", generation: "gen", messageId: "a-1" });
  const subframe = { ...h.event, senderFrame: {} };
  assert.equal(await h.invoke(notificationChannels.pending, undefined, subframe), null);
  await h.invoke(notificationChannels.acknowledge, 1, subframe);
  assert.equal(await h.invoke(notificationChannels.pending), target);
  await h.invoke(notificationChannels.acknowledge, 1);
  assert.equal(await h.invoke(notificationChannels.pending), null);
});

test("a stalled page and a failed Windows registration leave replay pending rather than posting via Electron", async t => {
  const h = await harness(t);
  h.sessions[0]!.head_seq = 0;
  h.state.malformed = true;
  await h.emit();
  h.state.malformed = false;
  h.state.blocked = true;
  await h.emit();
  assert.equal(h.posts.length, 0);
  assert.equal(h.logs.length, 2);
  h.state.blocked = false;
  await h.emit();
  assert.equal(h.posts.length, 1);
  assert.match(h.posts[0]!, /preview a-0/);
});
