import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createPluginBridgeClient, createPluginRpcClient } from "./pluginBridgeClient.js";

it("preserves candidate identity and structured admission diagnostics from the bridge", async () => {
  const diagnostic = { code: "duplicate_id", stage: "discovery", field: "id", reason: "conflict", path: "C:/workspace/plugins/demo", state: "CONFLICT" };
  const client = createPluginBridgeClient(async ({ method }) => ({
    id: "1", type: "response", method, error: null, payload: { plugins: [{
      id: "demo", candidate_id: "workspace/demo", source: "workspace", directory: "C:/workspace/plugins/demo",
      candidate_ref: "opaque-candidate", trust_ref: "opaque-trust",
      name: "demo", version: "1.0.0", description: "", enabled: true, can_toggle: false,
      state: "CONFLICT", error: "conflict", diagnostic, has_config_schema: false, supports_hot_unload: true, channels: [],
    }] },
  }));
  const [plugin] = await client.listPlugins();
  assert.equal(plugin.candidateId, "workspace/demo");
  assert.equal(plugin.candidateRef, "opaque-candidate");
  assert.equal(plugin.trustRef, "opaque-trust");
  assert.equal(plugin.source, "workspace");
  assert.equal(plugin.directory, "C:/workspace/plugins/demo");
  assert.equal(plugin.canToggle, false);
  assert.deepEqual(plugin.diagnostic, diagnostic);
  // #262: absent on the wire (a plugin with no declared renderer entries, or
  // one the backend has not yet started tracking) must default to empty,
  // never undefined — callers compare its length directly.
  assert.deepEqual(plugin.pendingRendererKinds, []);
});

it("atomic private config saves retain full stored references and reject a malformed receipt", async () => {
  let stored: Record<string, unknown> = { reference: "${SYNTHETIC_KEY}", untouched: 7 };
  let malformed = false;
  const client = createPluginBridgeClient(async ({ method, payload }) => {
    assert.equal(method, "plugin.config.patchLocal");
    assert.equal(payload.plugin_id, "demo");
    assert.equal(typeof payload.operation_id, "string");
    assert.ok(payload.patch && typeof payload.patch === "object");
    stored = { ...stored, ...payload.patch };
    return { id: "reply", type: "response", method, error: null, payload: malformed ? { changed: true } : {
      plugin_id: "demo", values: stored, env_status: { reference: "set" }, generation: 3, changed: true, reloaded_plugins: ["demo"],
    } };
  });
  const saved = await client.patchConfig("demo", { enabled_option: true }, { operationId: "original-op" });
  assert.deepEqual(saved.values, { reference: "${SYNTHETIC_KEY}", untouched: 7, enabled_option: true });
  assert.deepEqual(saved.reloaded_plugins, ["demo"]);
  malformed = true;
  await assert.rejects(client.patchConfig("demo", { enabled_option: false }, { operationId: "next-op" }), /响应格式无效/);
});

it("surfaces pendingRendererKinds verbatim when the backend reports them (#262 AC1)", async () => {
  const client = createPluginBridgeClient(async ({ method }) => ({
    id: "1", type: "response", method, error: null, payload: { plugins: [{
      id: "demo", candidate_id: "workspace/demo", source: "workspace", directory: "C:/workspace/plugins/demo",
      name: "demo", version: "1.0.0", description: "", enabled: true, can_toggle: true,
      state: "ACTIVE", error: "", diagnostic: null, has_config_schema: false, supports_hot_unload: true, channels: [],
      pending_renderer_kinds: ["background", "ui"],
    }] },
  }));
  const [plugin] = await client.listPlugins();
  assert.deepEqual(plugin.pendingRendererKinds, ["background", "ui"]);
});

it("maps injected services and channel declarations for plugin grouping (#363)", async () => {
  const client = createPluginBridgeClient(async ({ method }) => ({
    id: "1", type: "response", method, error: null, payload: { plugins: [{
      id: "qqbot", candidate_id: "builtin/qqbot", source: "builtin", directory: "plugins/qqbot",
      name: "QQBot", version: "1.0.0", description: "", enabled: true, can_toggle: true,
      state: "ACTIVE", error: "", diagnostic: null, has_config_schema: true, supports_hot_unload: true,
      inject: ["channels", "accounts", "config"],
      channels: [{ name: "qqbot", label: "QQBot", contact_label: "QQBot 用户 OpenID", chat_types: [{ type: "private", label: "私聊", chat_id_label: "用户 OpenID", chat_id_hint: null, prefix: "c2c:" }] }],
    }] },
  }));
  const [plugin] = await client.listPlugins();
  assert.deepEqual(plugin.inject, ["channels", "accounts", "config"]);
  assert.deepEqual(plugin.channels, [{
    name: "qqbot", label: "QQBot", contactLabel: "QQBot 用户 OpenID",
    chatTypes: [{ type: "private", label: "私聊", chatIdLabel: "用户 OpenID", chatIdHint: null, prefix: "c2c:" }],
  }]);
});

it("lists channels with their provider and runtime state (#363)", async () => {
  const calls: unknown[] = [];
  const client = createPluginBridgeClient(async (request) => {
    calls.push(request);
    return { id: "1", type: "response", method: request.method, error: null, payload: { channels: [
      { name: "desktop", label: "桌面端", contact_label: null, chat_types: [], plugin_id: null, plugin_enabled: true, state: "active", error: "", status: null },
      { name: "qqbot", label: "QQBot", contact_label: "QQBot 用户 OpenID", chat_types: [], plugin_id: "qqbot", plugin_enabled: false, state: "plugin_disabled", error: "", status: null },
      { name: "demo", label: "Demo", contact_label: null, chat_types: [], plugin_id: "demo", plugin_enabled: true, state: "active", error: "", status: { connected: true, account: "bot" } },
    ] } };
  });
  const channels = await client.listChannels();
  assert.deepEqual(calls, [{ method: "channels.list", payload: {} }]);
  assert.deepEqual(channels[1], {
    name: "qqbot", label: "QQBot", contactLabel: "QQBot 用户 OpenID", chatTypes: [],
    pluginId: "qqbot", pluginEnabled: false, state: "plugin_disabled", error: "", status: null,
  });
  assert.equal(channels[0].pluginId, null);
  assert.deepEqual(channels[2].status, { connected: true, account: "bot" });
});

describe("reportActivation (#262)", () => {
  it("sends a success report without a reason field", async () => {
    const calls: unknown[] = [];
    const client = createPluginBridgeClient(async (request) => {
      calls.push(request);
      return { id: "1", type: "response", method: request.method, error: null, payload: {} };
    });
    await client.reportActivation("demo", "ui", { ok: true, activationToken: "token-1" });
    assert.deepEqual(calls, [{
      method: "plugins.activation.report",
      payload: { plugin_id: "demo", kind: "ui", ok: true, activation_token: "token-1" },
    }]);
  });

  it("sends a failure report including its reason", async () => {
    const calls: unknown[] = [];
    const client = createPluginBridgeClient(async (request) => {
      calls.push(request);
      return { id: "1", type: "response", method: request.method, error: null, payload: {} };
    });
    await client.reportActivation("demo", "background", { ok: false, reason: "module threw", activationToken: "token-1" });
    assert.deepEqual(calls, [{
      method: "plugins.activation.report",
      payload: { plugin_id: "demo", kind: "background", ok: false, activation_token: "token-1", reason: "module threw" },
    }]);
  });
});

describe("createPluginRpcClient", () => {
  it("does not touch window.miraDesktop until a call is actually made", () => {
    // Building the client (as pluginUiModuleContract.tsx does once per
    // plugin at UI registration time) must not require window.miraDesktop
    // to exist yet; only invoking .call() should reach it.
    assert.doesNotThrow(() => createPluginRpcClient("demo"));
  });
});
