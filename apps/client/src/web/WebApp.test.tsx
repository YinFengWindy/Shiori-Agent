/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { changeInputValue, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { CLIENT_API_VERSION } from "../api/requests.generated";
import type { ClientAccount, ClientInstanceInfo, ClientPluginCatalogEntry, ClientRole, ClientSessionSnapshot } from "../api/responses.generated";
import { WebApp } from "./WebApp";
import { testSettings } from "../settings/settingsTestHarness";
import { pluginEntry } from "../plugins/pluginTestHarness";

const role: ClientRole = { id: "joye", name: "Joye", description: "", system_prompt: "", background: "",
  profile: { version: 1, character: { profile: "", personality: "", behavior_rules: "", response_constraints: "", nickname: "" } },
  runtime_config: {}, memory_init_state: {}, avatar: null, avatar_abs: null, chat_background: null, chat_background_abs: null,
  illustrations: [], illustrations_abs: [], asset_categories: [], asset_category_bindings: {}, plugin_state: {}, created_at: "", updated_at: "" };
const session: ClientSessionSnapshot = { session: { key: "role:joye", created_at: "", updated_at: "", last_consolidated: 0, metadata: { role_id: "joye" }, revision: 1 },
  page: { messages: [], limit: 50, has_more: false, oldest_seq: null, newest_seq: null, session_oldest_seq: null,
    session_newest_seq: null, total_count: 0, before_seq: null, next_before_seq: null, revision: 1 },
  revision: 1, epoch: "epoch", active_turn: null, connection_id: "connection", watermark: 0, observed_watermark: 0 };
const account: ClientAccount = { id: "account", account_version: "one", plugin_id: "platform", platform: "Platform", platform_account_id: "42", config_ref: "private-config", display_name: "Shared account", avatar_url: "", role_id: role.id, runtime_active: false, connection: "offline", capabilities: ["groups"], error: "", response_rules: { private_enabled: true, group_enabled: true, blocked_sender_ids: [], allow_full_tools: false } };

async function mountWebShell(roles: ClientRole[] = [role], plugins: ClientPluginCatalogEntry[] = [], mobile = false,
  { pairing, host = null, companion, tapDevice, tapId = "tap" }: { tapDevice?: string; tapId?: string; pairing?: { ticket: string; fetch: typeof fetch }; host?: ClientInstanceInfo["host"]; companion?: boolean } = {}) {
  let connections = 0;
  const nativeIdentities: unknown[] = [];
  const acknowledgedTaps: string[] = [];
  let accounts = [account], watermark = 0;
  let deliverEvent: (event: unknown) => void;
  let disconnect: () => void;
  let acknowledgeRules: (() => void) | undefined;
  const methods: string[] = [];
  class Socket {
    static OPEN = 1;
    readyState = 1;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() { disconnect = () => this.close(); deliverEvent = event => this.emit(event); connections++; queueMicrotask(() => this.emit({ type: "ready", protocol: 1, client_api_version: CLIENT_API_VERSION,
      instance_id: "instance", device: { id: "device" }, connection_id: "connection", epoch: "epoch" })); }
    emit(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
    send(text: string) {
      const request = JSON.parse(text); if (request.type === "ping") return;
      methods.push(request.method);
      if (request.method === "accounts.rules.set") {
        acknowledgeRules = () => {
          accounts = accounts.map(item => item.id === request.payload.account_id ? { ...item, response_rules: { ...item.response_rules, ...request.payload.patch } } : item);
          this.emit({ id: request.id, type: "response", method: request.method, payload: { account: accounts[0] }, error: null });
        };
        return;
      }
      if (request.method === "settings.apply") {
        queueMicrotask(() => this.emit({ id: request.id, type: "response", method: request.method, payload: {},
          error: { code: "conflict", message: "设置版本已更新", details: { request_outcome: "rejected" } } }));
        return;
      }
      if (request.method === "accounts.delete") accounts = [];
      const payload = request.method === "roles.list" ? { roles } : request.method === "session.sync" ? (tapDevice ? {
        ...session, page: { ...session.page, messages: [{ id: "msg", role: "assistant", seq: 1, content: "通知原文", timestamp: "saved" }] },
      } : session)
        : request.method === "notifications.sync" ? { instance_id: "instance", sessions: [{ role_id: "joye", session_key: "role:joye", generation: "g", revision: 1, read_through_seq: -1, head_seq: 1 }] }
        : request.method === "notifications.page" ? { items: [], active: [{ message_id: "msg", seq: 1, role_name: "Joye", kind: "text", preview: "通知原文", avatar: null, image: null }], scanned_through: 1, read_through_seq: -1 }
        : request.method === "settings.read" ? testSettings()
        : request.method === "remote.status" ? { epoch: "epoch", revision: "revision-1", instance_id: "instance", enabled: true, public_origin: "https://shiori.example", port: 18765, local_url: "http://127.0.0.1:18765", listener_state: "listening", error: null, current_device_id: "device", devices: [] }
        : request.method === "instance.info" ? { instance_id: "instance", epoch: "epoch", generation: 1, client_api_version: CLIENT_API_VERSION, backend: { version: null, build_id: null }, connection: { authority: "paired_owner", device_id: "device" }, host }
        : request.method === "instance.host.status" && host ? { available: true, host_ref: host.host_ref, host_epoch: host.host_epoch, update: null }
        : request.method === "plugins.catalog" ? { epoch: "epoch", generation: 1, revision: "revision", plugins }
        : request.method === "roles.modelOptions" ? { registrations: [] }
        : request.method === "accounts.list" ? { accounts }
        : request.method === "accounts.delete" ? { account_id: account.id, account_version: account.account_version }
        : request.method === "session.imageHistory" ? { role_id: "joye", session_key: "role:joye", epoch: "epoch", revision: 1,
          media_items: [{ message_id: "msg", seq: 1, timestamp: null, media_items: [{ id: "image", version: "1", name: "photo.png", kind: "image", mime_type: "image/png", size_bytes: 40, availability: "available", source_id: null, url: "/api/resource/image", index: 0 }] }] }
        : request.method === "roles.tasks.list" ? { tasks: [] }
        : request.method === "memory.provider" ? { plugin_id: null, provider_revision: null, status: "disabled", error: "" }
        : request.method === "phone.conversations.list" ? { conversations: [] }
        : request.method === "phone.listening.defaults" ? { default_daily_cap: 10 }
        : request.method === "identities.list" ? { identities: [] } : null;
      assert.ok(payload, `unexpected method ${request.method}`);
      queueMicrotask(() => this.emit({ id: request.id, type: "response", method: request.method, payload, error: null }));
    }
    close() { this.readyState = 3; this.onclose?.(); }
  }
  const previous = new Map<string, PropertyDescriptor | undefined>();
  const globals: Record<string, PropertyDescriptor> = {
    location: { get: () => window.location }, history: { get: () => window.history }, WebSocket: { value: Socket },
    fetch: { value: pairing?.fetch ?? (async () => Response.json({ instance_id: "instance", device: { id: "device" } })) },
  };
  for (const [name, descriptor] of Object.entries(globals)) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, ...descriptor });
  }
  let installedHistory = false;
  function Browser() {
    if (!installedHistory) {
      window.location.href = `https://shiori.example/${pairing ? `#ticket=${pairing.ticket}` : ""}`;
      installedHistory = true;
      if (mobile) {
        // The selected native session is committed only after the candidate is authorized.
        window.ShioriAndroid = { onmessage: null, postMessage(text) {
          const { id, method, payload } = JSON.parse(text);
          methods.push(method);
          if (method === "connectionReady") nativeIdentities.push(payload);
          if (method === "acknowledgeNotification") {
            acknowledgedTaps.push(payload.id);
            if (payload.id === tapId) tapId = "";
          }
          const result = method === "info" ? { platform: "android", protocol: 1, version: "0.1.2", capabilities: { connectionReady: true, companion, notifications: Boolean(tapDevice) } }
            : method === "pendingNotification" ? { target: tapId ? { id: tapId, instanceId: "instance", deviceId: tapDevice, roleId: "joye", sessionKey: "role:joye", generation: "g", messageId: "msg" } : null }
            : method === "companionStatus" ? { enabled: true, state: "reconnecting" } : { accepted: true };
          queueMicrotask(() => window.ShioriAndroid?.onmessage?.({ data: JSON.stringify({ id, result }) }));
        } };
        document.documentElement.dataset.client = "android";
        const matchMedia = window.matchMedia.bind(window);
        window.matchMedia = query => {
          const result = matchMedia(query);
          if (query.includes("prefers-reduced-motion")) Object.defineProperty(result, "matches", { value: true });
          return result;
        };
      }
      // HappyDOM replaceState truncates Forward entries. Model browser history's
      // replacement semantics, with actual queued popstate consumed by WebApp.
      let position = 0;
      const entries: unknown[] = [null];
      const history = {
        get state() { return entries[position]; }, get length() { return entries.length; },
        pushState(data: unknown) { entries.splice(position + 1); entries.push(data); position++; },
        replaceState(data: unknown) { entries[position] = data; },
        go(delta: number) { const next = position + delta; if (next < 0 || next >= entries.length) return; position = next; const state = entries[position]; setTimeout(() => window.dispatchEvent(new window.PopStateEvent("popstate", { state })), 0); },
        back() { this.go(-1); }, forward() { this.go(1); },
      };
      Object.defineProperty(window, "history", { configurable: true, value: history });
    }
    return <WebApp />;
  }
  const view = await mountTestComponent(<Browser />);
  return { view, methods, nativeIdentities, acknowledgedTaps, disconnect: () => disconnect(),
    tap(id: string) { tapId = id; window.dispatchEvent(new window.Event("shiori-notification-clicked")); },
    get connections() { return connections; }, acknowledgeRules() { assert.ok(acknowledgeRules); acknowledgeRules(); acknowledgeRules = undefined; }, updateAccounts(next: ClientAccount[]) {
    accounts = next;
    deliverEvent({ type: "event", method: "accounts.updated", payload: { account_id: account.id }, connection_id: "connection", epoch: "epoch", watermark: ++watermark });
  }, async cleanup() {
    await view.cleanup();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
    }
  } };
}

test("the actual Web shell preserves chat and failed settings drafts across browser navigation without Electron", async () => {
  const h = await mountWebShell(), { view, methods } = h;
  try {
    assert.equal("miraDesktop" in view.window, false);
    const open = () => view.container.querySelector<HTMLButtonElement>('[data-testid="role-card-joye"]')!.click();
    await act(async () => open());
    const input = view.container.querySelector("textarea"); assert.ok(input);
    await changeInputValue(input, "保留在 Joye 的草稿");
    assert.equal(h.connections, 1);
    await act(async () => {
      view.container.querySelector<HTMLButtonElement>('[aria-label="返回角色列表"]')!.click();
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    assert.equal(view.container.querySelector("textarea"), null);
    await act(async () => open());
    assert.equal(view.container.querySelector("textarea")?.value, "保留在 Joye 的草稿");
    assert.equal(h.connections, 1);
    await act(() => view.container.querySelector<HTMLButtonElement>('[aria-label="打开设置"]')!.click());
    const advanced = Array.from(view.container.querySelectorAll("button")).find(button => button.textContent === "高级");
    assert.ok(advanced); await act(() => advanced.click());
    const maxTokens = () => view.container.querySelector<HTMLInputElement>('[aria-label="单次回复长度上限"]');
    assert.equal(maxTokens()?.value, "1000");
    await changeInputValue(maxTokens()!, "2000");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
    assert.match(view.container.textContent ?? "", /设置版本已更新/);
    await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="返回"]')!.click(); await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(maxTokens(), null);
    await act(() => view.container.querySelector<HTMLButtonElement>('[aria-label="打开设置"]')!.click());
    assert.equal(maxTokens()?.value, "2000");
    assert.match(view.container.textContent ?? "", /设置版本已更新/);
    assert.equal(methods.filter(method => method === "settings.apply").length, 1);
    assert.equal(h.connections, 1);
  } finally { await h.cleanup(); }
});

test("phone long presses suppress the browser menu outside editors and leave native editing available", async () => {
  const h = await mountWebShell([role], [], true);
  try {
    const row = h.view.container.querySelector<HTMLButtonElement>('[data-testid="role-card-joye"]')!;
    const longPress = (target: Element) => target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    assert.equal(longPress(row), false);
    await act(async () => row.click());
    assert.equal(longPress(h.view.container.querySelector("textarea")!), true);
  } finally { await h.cleanup(); }
});

test("Android presentation keeps the shared connection and chat draft through its native menu and role pages", async t => {
  const h = await mountWebShell([role], [], true);
  const named = (text: string) => { const button = Array.from(document.querySelectorAll("button")).find(item => item.textContent === text); assert.ok(button, text); return button; };
  const pause = () => new Promise(resolve => setTimeout(resolve, 45));
  try {
    const rolesRead = h.methods.indexOf("roles.list");
    assert.ok(rolesRead >= 0 && h.methods.indexOf("connectionReady") > rolesRead);
    assert.deepEqual(h.nativeIdentities, [{}], "an older APK still gets an empty connection receipt");
    assert.equal(window.history.state.mobilePage, "chats");
    assert.ok(document.querySelector('[aria-label="主要导航"]'));
    await act(async () => h.view.container.querySelector<HTMLButtonElement>('[data-testid="role-card-joye"]')!.click());
    await changeInputValue(h.view.container.querySelector("textarea")!, "手机端保留的草稿");
    const openFromDrawer = async (label: string) => {
      await act(async () => h.view.container.querySelector<HTMLButtonElement>('[aria-label="打开聊天菜单"]')!.click());
      assert.equal(window.history.state.tool, "menu");
      await act(async () => { Array.from(document.querySelectorAll<HTMLButtonElement>("dialog[open] button")).find(button => button.textContent?.startsWith(label))!.click(); });
    };
    const back = async () => act(async () => { document.querySelector<HTMLButtonElement>('.client-chat [aria-label="返回"]')!.click(); await pause(); });
    const systemBack = async () => {
      await act(async () => { window.history.back(); await pause(); });
      // Closing a registered overlay traverses its entry after the React effect cleanup.
      await act(pause);
    };
    const sameChat = () => {
      assert.equal(window.history.state.kind, "chat");
      assert.equal(window.history.state.mobilePage, undefined);
      assert.equal(window.history.state.roleId, "joye");
      assert.equal(h.view.container.querySelector("textarea")?.value, "手机端保留的草稿");
    };
    // HappyDOM has no layout. Model a list taller than its viewport across real route remounts.
    const list = () => h.view.container.querySelector<HTMLDivElement>(".conversation-list")!;
    const proto = Object.getPrototypeOf(list());
    t.mock.getter(proto, "scrollHeight", function (this: HTMLElement) { return this.matches(".conversation-list") ? 2000 : 0; });
    t.mock.getter(proto, "clientHeight", function (this: HTMLElement) { return this.matches(".conversation-list") ? 500 : 0; });
    await act(async () => { list().scrollTop = 300; list().dispatchEvent(new Event("scroll")); });
    await openFromDrawer("角色详情");
    await act(async () => named("模型").click());
    await back();
    assert.equal(window.history.state.mobilePage, "role-overview");
    await back(); sameChat();
    await openFromDrawer("模型");
    assert.ok(document.querySelector('[data-testid="role-model-section"]'));
    await back(); sameChat();
    await openFromDrawer("搜索消息");
    const searchInput = document.querySelector('.mobile-chat-tool-page input[aria-label="搜索角色或消息"]');
    assert.ok(searchInput); assert.equal(document.activeElement, searchInput);
    await systemBack(); sameChat();
    await openFromDrawer("聊天相册");
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="查看第 1 张图片"]')!.click());
    assert.ok(document.querySelector('[aria-label="聊天图片放大预览"]'));
    await systemBack();
    assert.equal(window.history.state.mobilePage, "chat-gallery");
    await back(); sameChat();
    await openFromDrawer("当前状态");
    assert.ok(document.querySelector('.mobile-chat-tool-page [aria-label="当下想法"]'));
    await back(); sameChat();
    assert.equal(list().scrollTop, 300, "returning from a tool restores the reading position");
    await openFromDrawer("后台任务");
    assert.ok(h.methods.includes("roles.tasks.list"));
    await back(); sameChat();
    await openFromDrawer("外部会话");
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="旁听设置"]')!.click());
    await systemBack();
    assert.equal(window.history.state.mobilePage, "chat-phone");
    assert.ok(document.querySelector('[aria-label="旁听设置"]'));
    await back(); sameChat();
    assert.equal(h.connections, 1, "mobile navigation must not replace the shared connection or session owner");
  } finally { await h.cleanup(); }
});

test("Android pairing keeps a rejected link available for retry and offers the native scanner", async () => {
  const ticket = "expired-pairing-ticket";
  const submissions: unknown[] = [];
  const h = await mountWebShell([], [], true, { pairing: { ticket, fetch: async (url, options) => {
    if (url === "/api/session") return new Response(null, { status: submissions.length === 1 ? 503 : 401 });
    assert.equal(url, "/api/pair");
    submissions.push(JSON.parse(String(options?.body)));
    return new Response(null, { status: submissions.length === 1 ? 503 : 401 });
  } } });
  const submit = () => h.view.container.querySelector<HTMLButtonElement>('button[type="submit"]');
  try {
    assert.ok(submit());
    await changeInputValue(h.view.container.querySelector("input")!, "像素");
    await act(async () => submit()!.click());
    assert.ok(submit(), "the pairing form stays available when the session lookup is also offline");
    assert.equal(document.querySelector('[aria-label="主要导航"]'), null);
    await act(async () => submit()!.click());
    assert.deepEqual(submissions, Array(2).fill({ name: "像素", ticket }));
    assert.ok(submit(), "a rejected origin does not invalidate the link");
    assert.equal(h.view.container.querySelector("input")?.value, "像素");
    assert.ok(h.view.container.querySelector('[role="alert"]'));
    await act(async () => h.view.container.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
    assert.ok(h.methods.includes("openConnection"));
  } finally { await h.cleanup(); }
});

test("Android recovers an issued device cookie when reading the pairing response fails", async () => {
  let paired = false;
  const h = await mountWebShell([role], [], true, { pairing: { ticket: "response-interrupted-ticket", fetch: async url => {
    if (url === "/api/session") return paired
      ? Response.json({ instance_id: "instance", device: { id: "device" } })
      : new Response(null, { status: 401 });
    assert.equal(url, "/api/pair");
    assert.equal(paired, false, "a committed pairing is never submitted twice");
    paired = true;
    return new Response("{"); // Successful headers (including the cookie), incomplete JSON body.
  } } });
  try {
    await act(async () => h.view.container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    assert.ok(h.methods.includes("connectionReady"));
    assert.ok(document.querySelector('[aria-label="主要导航"]'));
  } finally { await h.cleanup(); }
});

test("Android binds the verified device but reads the companion only in settings", async () => {
  const h = await mountWebShell([role], [], true, { companion: true });
  try {
    assert.deepEqual(h.nativeIdentities, [{ instanceId: "instance", deviceId: "device" }]);
    assert.equal(h.methods.includes("companionStatus"), false);
    await act(async () => Array.from(document.querySelectorAll("button")).find(item => item.textContent === "设置")!.click());
    const toggle = document.querySelector('[role="switch"][aria-label="吟风陪伴"]');
    assert.equal(toggle?.getAttribute("aria-checked"), "true");
    assert.match(h.view.container.textContent ?? "", /重新连接电脑/);
    assert.equal(h.methods.includes("setCompanion"), false, "opening settings never starts a service");
  } finally { await h.cleanup(); }
});

test("Android cannot bind an HTTP session to another socket's device", async () => {
  const h = await mountWebShell([role], [], true, { companion: true, pairing: {
    ticket: "different-device", fetch: async () => Response.json({ instance_id: "instance", device: { id: "other" } }),
  } });
  try {
    assert.deepEqual(h.nativeIdentities, []);
    assert.ok(document.querySelector('button[type="submit"]'), "a mismatched identity requires pairing again");
  } finally { await h.cleanup(); }
});

test("Android instance changes protect an unfinished model while ordinary settings navigation keeps it", async () => {
  const h = await mountWebShell([role], [], true);
  const calls: string[] = [];
  window.ShioriAndroid = { onmessage: null, postMessage(text) {
    const request = JSON.parse(text); calls.push(request.method);
    queueMicrotask(() => window.ShioriAndroid?.onmessage?.({ data: JSON.stringify({ id: request.id,
      result: request.method === "info" ? { version: "0.1.0", platform: "android", protocol: 1 } : {} }) }));
  } };
  const named = (text: string) => { const button = Array.from(document.querySelectorAll("button")).find(item => item.textContent === text); assert.ok(button, text); return button; };
  const pause = () => new Promise(resolve => setTimeout(resolve, 45));
  const model = () => document.querySelector<HTMLInputElement>('[aria-label="模型"]');
  const home = async () => act(async () => { document.querySelector<HTMLButtonElement>('.mobile-settings-header [aria-label="返回"]')!.click(); await pause(); });
  const switchInstance = async () => act(async () => { Array.from(document.querySelectorAll("button")).find(item => item.querySelector(".mobile-row-text > span")?.textContent === "账号")!.click(); });
  try {
    await act(async () => named("设置").click());
    assert.equal(document.querySelector('[aria-label="吟风陪伴"]'), null);
    assert.equal(calls.includes("companionStatus"), false);
    await act(async () => named("模型与服务").click());
    await act(async () => named("添加模型").click());
    await changeInputValue(model()!, "unfinished-model");
    await home();
    assert.equal(window.history.state.mobilePage, "settings-home");
    await switchInstance();
    assert.equal(calls.includes("openConnection"), false);
    assert.ok(named("放弃修改并离开"));
    await act(async () => { named("取消").click(); await pause(); });
    await act(async () => named("模型与服务").click());
    assert.equal(model()?.value, "unfinished-model");
    await home();
    await switchInstance();
    await act(async () => { named("放弃修改并离开").click(); await pause(); });
    assert.equal(calls.filter(method => method === "openConnection").length, 1);
    assert.equal(h.methods.includes("settings.apply"), false);
  } finally { await h.cleanup(); }
});

test("account browser Forward restores its exact destination", async () => {
  const h = await mountWebShell();
  const named = (text: string) => { const button = Array.from(document.querySelectorAll("button")).find(item => item.textContent === text); assert.ok(button, text); return button; };
  const pause = () => new Promise(resolve => setTimeout(resolve, 45));
  try {
    await act(async () => h.view.container.querySelector<HTMLButtonElement>('[data-testid="role-card-joye"]')!.click());
    await act(async () => h.view.container.querySelector<HTMLButtonElement>('[data-testid="chat-header-avatar-button"]')!.click());
    await act(async () => named("账号").click());
    await act(async () => Array.from(document.querySelectorAll("button")).find(item => item.textContent?.includes("Shared account"))!.click());
    assert.ok(document.querySelector('[aria-label="关闭账号详情"]'));
    const accountEntry = window.history.state, length = window.history.length;
    assert.deepEqual(accountEntry.account, { accountId: account.id, version: account.account_version });
    assert.equal(accountEntry.roleId, role.id);
    assert.equal(JSON.stringify(accountEntry).includes(account.config_ref), false);
    await act(async () => { window.history.back(); await pause(); });
    assert.equal(document.querySelector('[aria-label="关闭账号详情"]'), null);
    await act(async () => { window.history.forward(); await pause(); });
    assert.ok(document.querySelector('[aria-label="关闭账号详情"]'), "Forward must restore the account detail whose history entry was replayed");
    assert.equal(window.history.length, length, "restoring an overlay replaces its token without adding an entry");
    await act(async () => { window.history.back(); await pause(); });
    await act(async () => { window.history.back(); await pause(); });
    assert.equal(h.view.container.querySelector('[data-testid="role-detail-page"]'), null);
    await act(async () => { window.history.forward(); await pause(); });
    await act(async () => { window.history.forward(); await pause(); });
    assert.ok(document.querySelector('[aria-label="关闭账号详情"]'), "the account tab restores after the role page was unmounted");
    assert.equal(window.history.length, length);
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭账号详情"]')!.click());
    await act(async () => { await pause(); });
    assert.equal(window.history.state.account, undefined, "direct close clears only the current destination");
    await act(async () => h.updateAccounts([{ ...account, account_version: "replacement", display_name: "Replacement account" }]));
    await act(async () => { window.history.forward(); await pause(); });
    assert.deepEqual(window.history.state.account, accountEntry.account);
    const dialog = document.querySelector('[role="dialog"]')!;
    assert.match(dialog.textContent ?? "", /账号已失效/);
    assert.equal(dialog.querySelector("textarea"), null, "old history cannot edit a replacement incarnation");
  } finally { await h.cleanup(); }
});

test("Web access edits use the common leave guard and browser history restores the exact section", async () => {
  const h = await mountWebShell();
  const named = (text: string) => { const button = Array.from(document.querySelectorAll("button")).find(item => item.textContent === text); assert.ok(button, text); return button; };
  const pause = () => new Promise(resolve => setTimeout(resolve, 45));
  try {
    await act(async () => h.view.container.querySelector<HTMLButtonElement>('[aria-label="打开设置"]')!.click());
    await act(async () => named("连接与设备").click());
    const port = () => h.view.container.querySelector<HTMLInputElement>('[aria-label="后端接入端口"]');
    assert.equal(port()?.value, "18765");
    await changeInputValue(port()!, "18.");
    await act(async () => named("模型").click());
    assert.ok(named("放弃修改并离开"));
    await act(async () => { named("取消").click(); await pause(); });
    assert.equal(port()?.value, "18.");
    assert.equal(window.history.state.settingsSection, "access");
    await act(async () => named("还原").click());
    await act(async () => { window.history.back(); await pause(); });
    assert.equal(port(), null);
    await act(async () => { window.history.forward(); await pause(); });
    assert.equal(port()?.value, "18765");
    assert.equal(window.history.state.settingsSection, "access");
    assert.equal(JSON.stringify(window.history.state).includes("18765"), false);
    assert.equal(h.methods.includes("remote.configure"), false);
  } finally { await h.cleanup(); }
});

test("account history keeps dirty and pending drafts until approved close, and deletion clears the route", async () => {
  const h = await mountWebShell();
  const named = (text: string) => { const button = Array.from(document.querySelectorAll("button")).find(item => item.textContent === text); assert.ok(button, text); return button; };
  const pause = () => new Promise(resolve => setTimeout(resolve, 45));
  try {
    await act(async () => h.view.container.querySelector<HTMLButtonElement>('[data-testid="role-card-joye"]')!.click());
    await act(async () => h.view.container.querySelector<HTMLButtonElement>('[data-testid="chat-header-avatar-button"]')!.click());
    await act(async () => named("账号").click());
    await act(async () => Array.from(document.querySelectorAll("button")).find(item => item.textContent?.includes("Shared account"))!.click());
    const target = window.history.state.account, index = window.history.state.index;
    const input = document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!;
    await changeInputValue(input, "draft-peer");
    await act(async () => { window.history.back(); await pause(); });
    assert.ok(named("放弃修改并离开"));
    await act(async () => { named("取消").click(); await pause(); });
    assert.deepEqual(window.history.state.account, target); assert.equal(window.history.state.index, index);
    assert.equal(input.value, "draft-peer");
    await act(async () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(item => item.textContent === "保存")!.click());
    await changeInputValue(input, "later-peer");
    await act(async () => { window.history.back(); await pause(); });
    assert.equal(named("放弃修改并离开").disabled, true);
    assert.equal(input.value, "later-peer");
    await act(async () => h.acknowledgeRules());
    await act(async () => { named("放弃修改并离开").click(); await pause(); });
    assert.equal(document.querySelector('[aria-label="关闭账号详情"]'), null);
    assert.equal(window.history.state.account, undefined);
    await act(async () => { window.history.forward(); await pause(); });
    assert.ok(document.querySelector('[aria-label="关闭账号详情"]'));
    await act(async () => named("删除账号").click());
    await act(async () => { named("确认删除").click(); await pause(); });
    assert.equal(document.querySelector('[aria-label="关闭账号详情"]'), null);
    assert.equal(window.history.state.account, undefined);
    await act(async () => { window.history.forward(); await pause(); });
    assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /账号已失效/);
    assert.equal(document.querySelector('[role="dialog"] textarea'), null);
  } finally { await h.cleanup(); }
});

test("an unconfigured Web instance shares its unfinished onboarding model with settings and allows skipping", async () => {
  const h = await mountWebShell([]), { view } = h;
  const model = () => view.container.querySelector<HTMLInputElement>('[aria-label="模型"]');
  const button = (text: string) => Array.from(view.container.querySelectorAll("button")).find(item => item.textContent === text);
  try {
    assert.ok(model());
    await changeInputValue(model()!, "unfinished-local-model");
    await act(() => button("设置")!.click());
    assert.equal(model()?.value, "unfinished-local-model");
    await act(async () => { view.container.querySelector<HTMLButtonElement>('[aria-label="返回"]')!.click(); await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(model()?.value, "unfinished-local-model");
    await act(() => button("跳过")!.click());
    assert.equal(model(), null);
    assert.ok(view.container.querySelector('[aria-label="打开设置"]'));
    await act(() => view.container.querySelector<HTMLButtonElement>('[aria-label="打开设置"]')!.click());
    assert.equal(model()?.value, "unfinished-local-model");
    assert.equal(h.methods.includes("settings.apply"), false);
    assert.equal(h.connections, 1);
  } finally { await h.cleanup(); }
});

test("the browser exposes every shared domain and guards account and nested phone drafts", async () => {
  const h = await mountWebShell(), { view } = h;
  const named = (label: string) => {
    const found = Array.from(document.querySelectorAll("button")).find(item => item.textContent === label);
    assert.ok(found, `missing ${label}`); return found;
  };
  try {
    await act(async () => view.container.querySelector<HTMLButtonElement>('[data-testid="role-card-joye"]')!.click());
    await act(async () => view.container.querySelector<HTMLButtonElement>('[data-testid="chat-header-avatar-button"]')!.click());
    await act(async () => named("账号").click());
    const existing = Array.from(view.container.querySelectorAll("button")).find(item => item.textContent?.includes("Shared account"))!;
    await act(async () => existing.click());
    await changeInputValue(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!, "local-peer");
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭账号详情"]')!.click());
    assert.match(document.body.textContent ?? "", /未保存修改会被丢弃/);
    await act(async () => named("取消").click());
    assert.equal(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')!.value, "local-peer");
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭账号详情"]')!.click());
    await act(async () => named("放弃修改并离开").click());
    assert.equal(document.querySelector('[aria-label="关闭账号详情"]'), null);
    await act(async () => named("记忆").click());
    assert.match(view.container.textContent ?? "", /记忆服务未启用/);
    await act(async () => named("去聊天").click());
    await act(async () => view.container.querySelector<HTMLButtonElement>('[aria-label="查看角色任务"]')!.click());
    assert.ok(h.methods.includes("roles.tasks.list"));
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭角色任务"]')!.click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    await act(async () => view.container.querySelector<HTMLButtonElement>('[aria-label="打开角色手机"]')!.click());
    assert.match(document.body.textContent ?? "", /Shared account/);
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="旁听设置"]')!.click());
    const cap = document.querySelector<HTMLInputElement>('[role="dialog"] input[inputmode="numeric"]');
    assert.ok(cap); assert.equal(cap.value, "10");
    await changeInputValue(cap, "20");
    await act(async () => document.querySelector('[role="dialog"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    assert.match(document.body.textContent ?? "", /默认旁听上限的未保存修改/);
    assert.equal(cap.value, "20");
    await act(async () => named("取消").click());
    assert.ok(document.querySelector('[aria-label="关闭角色手机"]'));
    await act(async () => { window.history.back(); await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.match(document.body.textContent ?? "", /默认旁听上限的未保存修改/);
    await act(async () => named("取消").click());
    assert.equal(cap.value, "20", "browser Back cancellation keeps the phone draft and current history entry");
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭角色手机"]')!.click());
    await act(async () => named("放弃修改并离开").click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)); });
    assert.equal(document.querySelector('[aria-label="关闭角色手机"]'), null);
    await act(async () => view.container.querySelector<HTMLButtonElement>('[aria-label="打开设置"]')!.click());
    await act(async () => named("我的身份").click());
    assert.ok(h.methods.includes("identities.list"));
    assert.ok(h.methods.includes("accounts.list"));
    assert.ok(h.methods.includes("memory.provider"));
    assert.ok(h.methods.includes("phone.conversations.list"));
    assert.ok(h.methods.includes("phone.listening.defaults"));
    assert.equal("miraDesktop" in view.window, false);
  } finally { await h.cleanup(); }
});

test("Web About keeps the Windows update card and contacts without instance management", async () => {
  const h = await mountWebShell();
  try {
    await act(async () => h.view.container.querySelector<HTMLButtonElement>('[aria-label="打开设置"]')!.click());
    const route = Array.from(h.view.container.querySelectorAll("button")).find(item => item.textContent === "关于");
    assert.ok(route);
    await act(async () => route.click());
    const about = h.view.container.querySelector('[data-testid="about-settings"]');
    assert.ok(about);
    assert.ok(about.querySelector('[aria-label="Windows 应用更新"]'));
    assert.ok(about.querySelector('[aria-label="联系"]'));
    assert.equal(about.querySelector('[aria-label="版本"], [aria-label="Windows Shiori"], [aria-label="诊断报告"]'), null);
  } finally { await h.cleanup(); }
});

test("Web plugin management has no generic config action and preserves details and package confirmation history", async () => {
  const plugin = { ...pluginEntry(), name: "Phone plugin" };
  const h = await mountWebShell([role], [plugin]);
  const named = (text: string) => { const item = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(item => item.textContent === text); assert.ok(item, text); return item; };
  const pause = () => new Promise(resolve => setTimeout(resolve, 45));
  try {
    await act(async () => h.view.container.querySelector<HTMLButtonElement>('[aria-label="打开设置"]')!.click());
    await act(async () => named("插件").click());
    const row = h.view.container.querySelector('[data-plugin-row="candidate-a"]'); assert.ok(row);
    assert.equal(row.querySelector('[aria-label="Phone plugin 通用配置"]'), null);
    await act(async () => row.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!.click());
    assert.ok(document.querySelector('[aria-label="关闭插件详情"]'));
    const detailHistoryLength = window.history.length;
    assert.equal(window.history.state.pluginEntryRef, "candidate-a");
    await act(async () => { window.history.back(); await pause(); });
    assert.equal(document.querySelector('[aria-label="关闭插件详情"]'), null);
    await act(async () => { window.history.forward(); await pause(); });
    assert.ok(document.querySelector('[aria-label="关闭插件详情"]'));
    assert.equal(window.history.length, detailHistoryLength);
    await act(async () => document.querySelector<HTMLButtonElement>('[data-plugin-action="uninstall"]')!.click());
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 2);
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); await pause(); });
    assert.ok(document.querySelector('[aria-label="关闭插件详情"]'));
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 1, "Escape closes only the nested package confirmation");
    await act(async () => document.querySelector<HTMLButtonElement>('[data-plugin-action="uninstall"]')!.click());
    await act(async () => { window.history.back(); await pause(); });
    assert.ok(document.querySelector('[aria-label="关闭插件详情"]'));
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 1, "browser Back consumes only the package confirmation entry");
    assert.equal(h.methods.includes("plugins.uninstall"), false);
    await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="关闭插件详情"]')!.click(); await pause(); });
    assert.equal(window.history.state.settingsSection, "plugins");
    assert.equal(window.history.state.pluginEntryRef, undefined);
  } finally { await h.cleanup(); }
});

test("Android plugin management keeps details, system Back and toolbar Back without a generic config action", async () => {
  const h = await mountWebShell([role], [{ ...pluginEntry(), name: "Phone plugin" }], true);
  const named = (text: string) => {
    const button = Array.from(document.querySelectorAll("button")).find(item => item.textContent === text);
    assert.ok(button, text);
    return button;
  };
  const toolbarBack = () => document.querySelector<HTMLButtonElement>(".mobile-settings-header button")!.click();
  const pause = () => new Promise(resolve => setTimeout(resolve, 45));
  try {
    await act(async () => named("设置").click());
    await act(async () => named("插件管理").click());
    const list = window.history.state;
    const row = document.querySelector('[data-plugin-row="candidate-a"]'); assert.ok(row);
    assert.equal(row.querySelector('[aria-label="Phone plugin 通用配置"]'), null);
    await act(async () => named("Phone plugin").click());
    assert.ok(document.querySelector('[aria-label="关闭插件详情"]'));
    await act(async () => { window.history.back(); await pause(); });
    assert.deepEqual(window.history.state, list);
    assert.equal(document.querySelector('[aria-label="关闭插件详情"]'), null);
    await act(async () => { toolbarBack(); await pause(); });
    assert.equal(window.history.state.mobilePage, "settings-home");
  } finally { await h.cleanup(); }
});

test("Android About checks the local UI bundle through the native updater", async () => {
  const h = await mountWebShell([role], [], true);
  const bundle = { id: "installed", sourceRevision: "aaaaaaaa", sequence: 1, embedded: true };
  const ota = { current: bundle, staged: null, enabled: true, channel: "stable", phase: "idle" };
  window.ShioriAndroid = { onmessage: null, postMessage(text) {
    const request = JSON.parse(text);
    const result = request.method === "info" ? { platform: "android", protocol: 1, version: "1.2.3", ota }
      : { ...ota, staged: { ...bundle, sourceRevision: "bbbbbbbb" } };
    queueMicrotask(() => window.ShioriAndroid?.onmessage?.({ data: JSON.stringify({ id: request.id, result }) }));
  } };
  const named = (text: string) => {
    const button = Array.from(document.querySelectorAll("button")).find(item => item.textContent?.trim() === text);
    assert.ok(button, text);
    return button;
  };
  try {
    await act(async () => named("设置").click());
    await act(async () => named("关于 Shiori").click());
    const client = document.querySelector('[aria-label="Android 客户端"]');
    assert.match(client?.textContent ?? "", /1\.2\.3/);
    assert.ok(document.querySelector('[aria-label="联系"]'));
    assert.equal(document.querySelector('[aria-label="连接的实例"], [aria-label="Windows Shiori"], [aria-label="诊断报告"]'), null);
    assert.equal(document.querySelector('[aria-label="Windows 应用更新"]'), null, "there is no Windows host in this connection");
    await act(async () => named("检查界面更新").click());
    assert.match(client?.querySelector('[role="status"]')?.textContent ?? "", /更新已下载，下次启动时使用/);
  } finally { await h.cleanup(); }
});

test("Android About announces a download and allows retry after a failed status read", { timeout: 8000 }, async () => {
  const h = await mountWebShell([role], [], true);
  const ota = { enabled: true, phase: "downloading", staged: null };
  let firstRead = true;
  let finishCheck: (() => void) | undefined;
  let observedReadFailure!: () => void;
  const readFailure = new Promise<void>(resolve => { observedReadFailure = resolve; });
  const updater: Window["ShioriAndroid"] = { onmessage: null, postMessage(text) {
    const { id, method } = JSON.parse(text);
    const reply = (response: object) => window.ShioriAndroid?.onmessage?.({ data: JSON.stringify({ id, ...response }) });
    if (method === "otaCheck") finishCheck = () => reply({ result: { ...ota, phase: "idle" } });
    else if (firstRead) {
      firstRead = false;
      queueMicrotask(() => reply({ result: { platform: "android", protocol: 1, version: "1.2.3", ota } }));
    } else queueMicrotask(() => { reply({ error: { message: "状态读取失败" } }); observedReadFailure(); });
  } };
  try {
    const open = (name: string) => Array.from(document.querySelectorAll("button")).find(button => button.textContent === name)!.click();
    await act(async () => open("设置"));
    // Only About's own first read starts this simulated download.
    window.ShioriAndroid = updater;
    await act(async () => open("关于 Shiori"));
    const card = document.querySelector('[aria-label="Android 客户端"]')!;
    const button = card.querySelector("button")!;
    const status = card.querySelector('[role="status"]')!;
    assert.match(status.textContent ?? "", /正在下载/);
    await act(async () => { await readFailure; });
    assert.match(card.querySelector('[role="alert"]')?.textContent ?? "", /状态读取失败/);
    assert.equal(button.disabled, false);
    await act(() => button.click());
    assert.match(status.textContent ?? "", /检查与下载/);
    assert.ok(finishCheck);
    await act(async () => finishCheck!());
    assert.equal(button.disabled, false);
    assert.equal(card.querySelector('[role="alert"]'), null);
  } finally { await h.cleanup(); }
});

test("Android About keeps remote update controls inert until their disclosure is opened", async () => {
  const h = await mountWebShell([role], [], true, { host: { host_ref: "windows", host_epoch: "main", platform: "win32",
    version: "0.8.0", available: true, capabilities: ["update.check"] } });
  const button = (name: string) => {
    const found = Array.from(h.view.container.querySelectorAll("button")).find(item => item.textContent?.trim() === name);
    assert.ok(found, name);
    return found;
  };
  try {
    await act(() => button("设置").click());
    await act(() => button("关于 Shiori").click());
    const toggle = button("远程 Windows 应用更新");
    const panel = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
    const update = panel?.querySelector('[aria-label="Windows 应用更新"]');
    assert.ok(update);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.ok(update.closest("[inert]"));
    await act(() => toggle.click());
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.equal(update.closest("[inert]"), null);
    await act(() => toggle.click());
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.ok(update.closest("[inert]"));
  } finally { await h.cleanup(); }
});

test("Android cold-start tap waits for the verified grant, opens the exact saved row and acknowledges it", async () => {
  const h = await mountWebShell([role], [], true, { companion: true, tapDevice: "device" });
  try {
    assert.ok(h.methods.indexOf("pendingNotification") > h.methods.indexOf("connectionReady"));
    assert.equal(window.history.state.roleId, "joye");
    assert.ok(h.view.container.querySelector('article[data-message-key="msg"]'));
    assert.ok(h.methods.indexOf("acknowledgeNotification") > h.methods.indexOf("session.sync"));
  } finally { await h.cleanup(); }
});

test("cancelling an Android tap keeps the draft and never reopens chat on refocus", { timeout: 8000 }, async t => {
  const h = await mountWebShell([role], [], true, { companion: true, tapDevice: "device", tapId: "" });
  const named = (text: string) => { const button = Array.from(document.querySelectorAll("button")).find(item => item.textContent === text); assert.ok(button, text); return button; };
  try {
    await act(async () => named("设置").click());
    await act(async () => named("连接与设备").click());
    const port = document.querySelector<HTMLInputElement>('[aria-label="后端接入端口"]')!;
    await changeInputValue(port, "18.");
    await act(async () => h.tap("first"));
    assert.ok(window.history.state.overlayToken, "the unsaved draft blocks the notification");
    await act(async () => h.tap("newer"));
    assert.deepEqual(h.acknowledgedTaps, []);
    // Dismiss the active leave prompt through the shared overlay boundary. Wait for
    // its history entry to retire before simulating the next foreground session.
    const dismissed = new Promise<void>(resolve => window.addEventListener("popstate", () => resolve(), { once: true }));
    await act(async () => { window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" })); });
    await act(async () => { await dismissed; });
    assert.equal(window.history.state.overlayToken, "");
    assert.equal(port.value, "18.");
    await act(async () => named("还原").click());
    const focus = t.mock.method(document, "hasFocus", () => false);
    await act(async () => { window.dispatchEvent(new window.Event("blur")); });
    focus.mock.mockImplementation(() => true);
    await act(async () => { window.dispatchEvent(new window.Event("focus")); });
    assert.equal(window.history.state.settingsSection, "access");
    assert.deepEqual(h.acknowledgedTaps, ["newer"]);
    assert.equal(h.methods.includes("notifications.read"), false);
    await act(async () => h.tap("again"));
    assert.equal(window.history.state.roleId, "joye");
    assert.deepEqual(h.acknowledgedTaps, ["newer", "again"]);
  } finally { await h.cleanup(); }
});

test("cancelling an Android tap while the socket is offline retires the native token without reading", async () => {
  const h = await mountWebShell([role], [], true, { companion: true, tapDevice: "device", tapId: "" });
  const named = (text: string) => { const button = Array.from(document.querySelectorAll("button")).find(item => item.textContent === text); assert.ok(button, text); return button; };
  try {
    await act(async () => named("设置").click());
    await act(async () => named("连接与设备").click());
    const port = document.querySelector<HTMLInputElement>('[aria-label="后端接入端口"]')!;
    await changeInputValue(port, "18.");
    await act(async () => h.tap("offline"));
    assert.ok(window.history.state.overlayToken);
    await act(async () => h.disconnect());
    assert.deepEqual(h.acknowledgedTaps, []);
    await act(async () => { window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape" })); });
    assert.deepEqual(h.acknowledgedTaps, ["offline"]);
    assert.equal(h.methods.includes("notifications.read"), false);
    assert.equal(port.value, "18.");
  } finally { await h.cleanup(); }
});

test("an Android tap from a superseded grant never navigates or acknowledges the new session", async () => {
  const h = await mountWebShell([role], [], true, { companion: true, tapDevice: "retired" });
  try {
    assert.ok(h.methods.includes("pendingNotification"));
    assert.equal(window.history.state.mobilePage, "chats");
    assert.equal(h.methods.includes("notifications.sync"), false);
    assert.equal(h.methods.includes("acknowledgeNotification"), false);
  } finally { await h.cleanup(); }
});
