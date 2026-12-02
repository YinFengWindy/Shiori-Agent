/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { changeInputValue, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { CLIENT_API_VERSION } from "../api/requests.generated";
import type { ClientRole, ClientSessionSnapshot } from "../api/responses.generated";
import { WebApp } from "./WebApp";

const role: ClientRole = { id: "joye", name: "Joye", description: "", system_prompt: "", background: "",
  profile: { version: 1, character: { profile: "", personality: "", behavior_rules: "", response_constraints: "", nickname: "" } },
  runtime_config: {}, memory_init_state: {}, avatar: null, avatar_abs: null, chat_background: null, chat_background_abs: null,
  illustrations: [], illustrations_abs: [], asset_categories: [], asset_category_bindings: {}, plugin_state: {}, created_at: "", updated_at: "" };
const session: ClientSessionSnapshot = { session: { key: "role:joye", created_at: "", updated_at: "", last_consolidated: 0, metadata: { role_id: "joye" }, revision: 1 },
  page: { messages: [], limit: 50, has_more: false, oldest_seq: null, newest_seq: null, session_oldest_seq: null,
    session_newest_seq: null, total_count: 0, before_seq: null, next_before_seq: null, revision: 1 },
  revision: 1, epoch: "epoch", active_turn: null, connection_id: "connection", watermark: 0, observed_watermark: 0 };

test("the actual Web shell opens shared chat without Electron and preserves its draft across browser Back", async () => {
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
      const payload = request.method === "roles.list" ? { roles: [role] } : request.method === "session.sync" ? session : null;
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
  try {
    assert.equal("miraDesktop" in view.window, false);
    const open = () => view.container.querySelector<HTMLButtonElement>('[data-testid="role-card-joye"]')!.click();
    await act(async () => open());
    const input = view.container.querySelector("textarea"); assert.ok(input);
    await changeInputValue(input, "保留在 Joye 的草稿");
    assert.equal(connections, 1);
    await act(async () => {
      view.container.querySelector<HTMLButtonElement>('[aria-label="返回角色列表"]')!.click();
      await new Promise(resolve => setTimeout(resolve, 30));
    });
    assert.equal(view.container.querySelector("textarea"), null);
    await act(async () => open());
    assert.equal(view.container.querySelector("textarea")?.value, "保留在 Joye 的草稿");
    assert.equal(connections, 1); assert.equal(methods.filter(method => method === "roles.list").length, 1);
  } finally {
    await view.cleanup();
    for (const [name, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name);
    }
  }
});
