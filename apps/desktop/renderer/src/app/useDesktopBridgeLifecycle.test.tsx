import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { act } from "react";
import type { BridgeEvent } from "@yinfengwindy/shiori-sdk";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { ClientRole, ClientSessionSnapshot } from "../../../../client/src/api/responses.generated";
import { createClientSessionStore } from "../../../../client/src/session/clientSessionStore";
import { createDesktopClientApi } from "../client/desktopClientApi";
import { createFeedbackRecorder } from "../shared/testing/feedbackRecorder";
import { useDesktopBridgeLifecycle } from "./useDesktopBridgeLifecycle";

const role: ClientRole = {
  id: "mira", name: "Mira", description: "", system_prompt: "", background: "",
  profile: { version: 1, character: { profile: "", personality: "", behavior_rules: "", response_constraints: "", nickname: "" } },
  runtime_config: {}, memory_init_state: {}, plugin_state: {}, avatar: null, avatar_abs: null,
  chat_background: null, chat_background_abs: null, illustrations: [], illustrations_abs: [],
  asset_categories: [], asset_category_bindings: {}, created_at: "", updated_at: "",
};

async function mountLifecycle({ health = "online", initialOpen = Promise.resolve(true) } = {}) {
  let listener!: (event: BridgeEvent) => void;
  let serverTurn: string | null = "turn-1", watermark = 0, resets = 0;
  const feedback = createFeedbackRecorder(), healthRef = { current: health };
  const healthChanges: string[] = [], invokedMethods: string[] = [], openedRoles: string[] = [];
  const identities: { connectionId: string; epoch: string }[] = [];
  const activeRoleIdRef = { current: "mira" };
  const ignore = () => {};
  const setHealth: Parameters<typeof useDesktopBridgeLifecycle>[0]["setHealth"] = value => {
    const next = typeof value === "function" ? value(healthRef.current) : value;
    healthRef.current = next; healthChanges.push(next);
  };
  const view = await mountTestComponent(null);
  function snapshot(): ClientSessionSnapshot {
    return {
      session: { key: "role:mira", created_at: "", updated_at: "", last_consolidated: 0, metadata: { role_id: "mira" }, revision: 1 },
      page: { messages: [{ id: "user-1", seq: 1, role: "user", content: "hello" }], limit: 50, has_more: false,
        oldest_seq: 1, newest_seq: 1, session_oldest_seq: 1, session_newest_seq: 1, total_count: 1,
        before_seq: null, next_before_seq: null, revision: 1 },
      revision: 1, epoch: "test-epoch", connection_id: "test-connection", watermark, observed_watermark: watermark,
      active_turn: serverTurn ? { turn_id: serverTurn, status: "running" } : null,
    };
  }
  Object.defineProperty(window, "miraDesktop", { configurable: true, value: {
    onEvent: (callback: typeof listener) => { listener = callback; return ignore; },
    windowState: async () => ({ isMaximized: false, isVisible: true }),
    bridgeStatus: async () => ({ running: true, connection: { connection_id: "test-connection", epoch: "test-epoch", client_api_version: 2 } }),
    invoke: async ({ method }: { method: string }) => {
      invokedMethods.push(method);
      return { id: "fixture", type: "response", method, error: null,
        payload: method === "roles.list" ? { roles: [role] } : method === "session.sync" ? snapshot()
          : method === "plugins.list" ? { plugins: [] } : {} };
    },
  } });
  const store = createClientSessionStore({
    request: createDesktopClientApi().request, scope: () => "test-instance:local", storage: window.localStorage,
    onError: message => feedback.reporter.error(message),
  });
  let lifecycle!: ReturnType<typeof useDesktopBridgeLifecycle>;
  function Harness() {
    lifecycle = useDesktopBridgeLifecycle({
      receiveChatEvent: store.receive, resetSharedChat: () => { resets++; store.disconnect(); },
      connectSharedChat: identity => { identities.push(identity); store.resetConnection(identity); },
      activeRoleId: "mira",
      setActiveRoleId: ignore,
      setHealth,
      setBridgeError: ignore, feedback: feedback.reporter, healthRef,
      setWindowMaximized: ignore, setWindowVisible: ignore, activeRoleIdRef,
      loadRolesFromBridge: store.refreshRoles,
      openRole: async roleId => { openedRoles.push(roleId); await initialOpen; return Boolean(await store.sync(roleId)); },
      buildNavigationEntry: () => ({ view: { kind: "chat" }, activeRoleId: "mira", settingsSection: "models", settingsSubsection: "" }),
      pushNavigationEntry: ignore,
    });
    return null;
  }
  await view.render(<Harness />);
  return {
    ...view, store, feedback, healthRef, healthChanges, invokedMethods, openedRoles, identities,
    roleReads: () => invokedMethods.filter(method => method === "roles.list").length, resets: () => resets, ready: () => lifecycle.ready,
    beginTurn: async (turnId: string) => { serverTurn = turnId; await act(async () => { await store.sync("mira"); }); },
    async emit(method: string, payload: BridgeEvent["payload"] = {}) {
      const business = method.startsWith("chat.") || method === "runtime.applied";
      const body = method.startsWith("chat.") ? { session_key: "role:mira", turn_id: "turn-1", ...payload }
        : method === "runtime.applied" ? { epoch: "test-epoch", ...payload } : payload;
      await act(async () => listener({ id: "event", type: "event", method, payload: body,
        ...(business ? { connection_id: "test-connection", epoch: "test-epoch", watermark: ++watermark } : {}) }));
    },
    async close() { await act(async () => store.disconnect()); await view.cleanup(); },
  };
}

describe("useDesktopBridgeLifecycle", () => {
  it("waits for the startup role and restores the missed authenticated connection identity", async () => {
    let finish!: (result: boolean) => void;
    const initialOpen = new Promise<boolean>(resolve => { finish = resolve; });
    const view = await mountLifecycle({ initialOpen });
    try {
      assert.deepEqual(view.openedRoles, ["mira"]);
      assert.equal(view.ready(), false);
      assert.deepEqual(view.identities, [{ connectionId: "test-connection", epoch: "test-epoch" }]);
      await act(async () => { finish(true); });
      assert.equal(view.ready(), true);
      assert.equal(view.store.readSession("mira")?.messages[0]?.id, "user-1");
    } finally { await view.close(); }
  });

  it("reloads an offline renderer once the main process reports its new connection", async () => {
    const view = await mountLifecycle();
    try {
      view.healthRef.current = "offline";
      view.healthChanges.length = 0; view.invokedMethods.length = 0; view.openedRoles.length = 0;
      await view.emit("bridge.ready", { connection_id: "test-connection", epoch: "test-epoch" });
      assert.deepEqual(view.healthChanges, ["connecting", "online"]);
      assert.equal(view.invokedMethods[0], "health");
      assert.deepEqual(view.openedRoles, ["mira"]);
      assert.deepEqual(view.feedback.messages("success"), ["连接已恢复"]);
    } finally { await view.close(); }
  });

  it("does not start a second recovery while the renderer is already reconnecting", async () => {
    const view = await mountLifecycle();
    try {
      view.healthRef.current = "connecting";
      view.healthChanges.length = 0; view.invokedMethods.length = 0;
      await view.emit("bridge.ready", { connection_id: "new-connection", epoch: "test-epoch" });
      assert.deepEqual(view.healthChanges, []);
      assert.deepEqual(view.invokedMethods, []);
      assert.equal(view.identities.at(-1)?.connectionId, "new-connection");
    } finally { await view.close(); }
  });
});

for (const method of ["plugins.changed", "plugins.reloaded"]) {
  it(`refreshes plugin availability after ${method} without reloading roles`, async () => {
    const view = await mountLifecycle();
    try {
      const beforeRoles = view.roleReads();
      const beforeLists = view.invokedMethods.filter(value => value === "plugins.list").length;
      await view.emit(method, { plugin_id: "demo", generation: 1 });
      assert.equal(view.invokedMethods.filter(value => value === "plugins.list").length, beforeLists + 1);
      assert.equal(view.roleReads(), beforeRoles);
    } finally { await view.close(); }
  });
}

it("trust activation preserves the shared running turn and streamed thinking", async () => {
  const view = await mountLifecycle();
  const applied: number[] = [];
  const off = view.store.subscribeEvents(notification => {
    if (notification.type === "event" && notification.event.method === "runtime.applied") applied.push(notification.event.payload.generation);
  });
  try {
    await view.beginTurn("supplement");
    await view.emit("chat.delta", { turn_id: "supplement", content_delta: "current reply", thinking_delta: "reasoning" });
    const current = view.store.readSession("mira"), beforeRoles = view.roleReads(), beforeResets = view.resets();
    await view.emit("runtime.applied", { generation: 2, changed: true });
    await act(async () => { await new Promise<void>(resolve => setTimeout(resolve, 220)); });
    assert.deepEqual(applied, [2]);
    assert.equal(view.roleReads(), beforeRoles + 1);
    assert.equal(view.resets(), beforeResets);
    assert.equal(view.store.readSession("mira"), current);
    assert.equal(view.store.getSnapshot().turns.mira?.turnId, "supplement");
    await view.emit("chat.delta", { turn_id: "supplement", content_delta: " continued", thinking_delta: " continued" });
    assert.equal(view.store.readSession("mira")?.messages.at(-1)?.content, "current reply continued");
    assert.equal(view.store.readSession("mira")?.messages.at(-1)?.reasoning_content, "reasoning continued");
  } finally { off(); await view.close(); }
});
