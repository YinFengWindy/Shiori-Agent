/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { changeInputValue, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { CLIENT_API_VERSION } from "../api/requests.generated";
import type { ClientRole, ClientSessionSnapshot } from "../api/responses.generated";
import { WebApp } from "./WebApp";
import { testSettings } from "../settings/settingsTestHarness";

const role: ClientRole = { id: "joye", name: "Joye", description: "", system_prompt: "", background: "",
  profile: { version: 1, character: { profile: "", personality: "", behavior_rules: "", response_constraints: "", nickname: "" } },
  runtime_config: {}, memory_init_state: {}, avatar: null, avatar_abs: null, chat_background: null, chat_background_abs: null,
  illustrations: [], illustrations_abs: [], asset_categories: [], asset_category_bindings: {}, plugin_state: {}, created_at: "", updated_at: "" };
const session: ClientSessionSnapshot = { session: { key: "role:joye", created_at: "", updated_at: "", last_consolidated: 0, metadata: { role_id: "joye" }, revision: 1 },
  page: { messages: [], limit: 50, has_more: false, oldest_seq: null, newest_seq: null, session_oldest_seq: null,
    session_newest_seq: null, total_count: 0, before_seq: null, next_before_seq: null, revision: 1 },
  revision: 1, epoch: "epoch", active_turn: null, connection_id: "connection", watermark: 0, observed_watermark: 0 };

async function mountWebShell(roles: ClientRole[] = [role]) {
  let connections = 0;
  const methods: string[] = [];
  class Socket {
    static OPEN = 1;
    readyState = 1;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() { connections++; queueMicrotask(() => this.emit({ type: "ready", protocol: 1, client_api_version: CLIENT_API_VERSION,
      instance_id: "instance", device: { id: "device" }, connection_id: "connection", epoch: "epoch" })); }
    emit(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
    send(text: string) {
      const request = JSON.parse(text); if (request.type === "ping") return;
      methods.push(request.method);
      if (request.method === "settings.apply") {
        queueMicrotask(() => this.emit({ id: request.id, type: "response", method: request.method, payload: {},
          error: { code: "conflict", message: "设置版本已更新", details: { request_outcome: "rejected" } } }));
        return;
      }
      const payload = request.method === "roles.list" ? { roles } : request.method === "session.sync" ? session
        : request.method === "settings.read" ? testSettings() : null;
      assert.ok(payload, `unexpected method ${request.method}`);
      queueMicrotask(() => this.emit({ id: request.id, type: "response", method: request.method, payload, error: null }));
    }
    close() { this.readyState = 3; this.onclose?.(); }
  }
  const previous = new Map<string, PropertyDescriptor | undefined>();
  const globals: Record<string, PropertyDescriptor> = {
    location: { get: () => window.location }, history: { get: () => window.history }, WebSocket: { value: Socket },
    fetch: { value: async () => Response.json({ instance_id: "instance", device: { id: "device" } }) },
  };
  for (const [name, descriptor] of Object.entries(globals)) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, ...descriptor });
  }
  function Browser() { window.location.href = "https://shiori.example/"; return <WebApp />; }
  const view = await mountTestComponent(<Browser />);
  return { view, methods, get connections() { return connections; }, async cleanup() {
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
