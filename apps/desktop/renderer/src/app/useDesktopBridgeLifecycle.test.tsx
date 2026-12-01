import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { act } from "react";
import type { BridgeEvent, SessionPayload } from "@yinfengwindy/shiori-sdk";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { createFeedbackRecorder } from "../shared/testing/feedbackRecorder";
import { useDesktopBridgeLifecycle } from "./useDesktopBridgeLifecycle";
import { createChatSession } from "../../../../client/src/session/createChatSession";
import { mergeSessionMessage } from "./sessionMessagePagination";
import { parseSessionMessageUpdatePayload } from "./desktopSessionProtocol";

async function mountLifecycle({ health = "online", viewKind = "chat", initialOpen = Promise.resolve(true) } = {}) {
  let listener!: (event: BridgeEvent) => void;
  const activeSessionRef: React.MutableRefObject<SessionPayload | null> = { current: {
    key: "role:mira", created_at: "", updated_at: "", last_consolidated: 0,
    metadata: {}, messages: [{ id: "user-1", seq: 1, role: "user", content: "hello" }],
  } };
  let persisted = activeSessionRef.current!.messages;
  let serverTurn: string | null = "turn-1", displayedTurn: string | null = null;
  const completions: string[] = [];
  const feedback = createFeedbackRecorder();
  const healthRef = { current: health };
  const healthChanges: string[] = [], invokedMethods: string[] = [], openedRoles: string[] = [];
  let roleReads = 0, sendingClears = 0;
  let unreadCounts: Record<string, number> = {};
  const ignore = () => {};
  const view = await mountTestComponent(null);
  const unavailable = async (): Promise<never> => { throw new Error("Not used by lifecycle assembly"); };
  const shared = createChatSession<SessionPayload>({
    scope: () => "test-instance:local",
    sync: async () => ({ session: { ...activeSessionRef.current!, messages: persisted }, revision: 1, epoch: "test-epoch",
      activeTurn: serverTurn ? { turnId: serverTurn, cancelling: false } : null }),
    page: unavailable, send: unavailable, cancel: unavailable,
    operation: async () => ({ found: false, status: "unknown", turnId: "", message: null }),
    uncertain: () => true,
  }, {
    read: () => activeSessionRef.current,
    write: (_role, session) => { activeSessionRef.current = session; },
    activeRole: () => "mira",
    turn: (_role, value) => { if (!value && displayedTurn) completions.push(displayedTurn); displayedTurn = value?.turnId ?? null; },
    report: message => feedback.reporter.error(message),
  }, window.localStorage);
  await shared.sync("mira");
  const args: Parameters<typeof useDesktopBridgeLifecycle>[0] = {
    receiveChatEvent: shared.receive, resetSharedChat: shared.reset,
    activeRoleId: "mira", activeIllustration: "",
    setActiveRoleId: ignore, setActiveIllustration: ignore,
    setHealth: value => { const next = typeof value === "function" ? value(healthRef.current) : value; healthRef.current = next; healthChanges.push(next); },
    setBridgeError: ignore, feedback: feedback.reporter, healthRef,
    setWindowMaximized: ignore, setWindowVisible: ignore,
    setUnreadCounts: value => { unreadCounts = typeof value === "function" ? value(unreadCounts) : value; },
    activeRoleIdRef: { current: "mira" }, activeSessionRef,
    mainViewRef: { current: { kind: viewKind } as never }, rolesRef: { current: [] },
    chooseIllustration: () => "",
    clearAllSendingSessions: () => { sendingClears++; shared.reset(); },
    commitActiveSession: session => { activeSessionRef.current = session; },
    loadRolesFromBridge: async () => { roleReads++; return [{ id: "mira" } as never]; },
    openRole: async roleId => { openedRoles.push(roleId); return initialOpen; },
    buildNavigationEntry: () => ({ view: { kind: "chat" }, activeRoleId: "mira", settingsSection: "models", settingsSubsection: "" }),
    pushNavigationEntry: ignore,
  };
  let lifecycle!: ReturnType<typeof useDesktopBridgeLifecycle>;
  function Harness() { lifecycle = useDesktopBridgeLifecycle(args); return null; }
  Object.defineProperty(window, "miraDesktop", { configurable: true, value: {
    onEvent: (callback: typeof listener) => { listener = callback; return ignore; },
    windowState: async () => ({ isMaximized: false, isVisible: true }),
    bridgeStatus: async () => ({ running: true }),
    invoke: async (request: { method: string }) => { invokedMethods.push(request.method); return { error: null, payload: request.method === "plugins.list" ? { plugins: [] } : {} }; },
    plugins: undefined,
  } });
  await view.render(<Harness />);
  return {
    ...view, activeSessionRef, completions, feedback, healthRef, healthChanges, invokedMethods, openedRoles,
    unreadCounts: () => unreadCounts, roleReads: () => roleReads, sendingClears: () => sendingClears, ready: () => lifecycle.ready,
    beginTurn: async (turnId: string) => { serverTurn = turnId; await shared.sync("mira"); },
    async emit(method: string, payload: BridgeEvent["payload"] = {}, id = "request-1") {
      const body = { session_key: "role:mira", turn_id: "turn-1", ...payload };
      if (["chat.done", "chat.cancelled", "chat.error"].includes(method) && body.turn_id === serverTurn) serverTurn = null;
      const update = parseSessionMessageUpdatePayload(payload);
      if (update) for (const message of update.messages?.length ? update.messages : update.message ? [update.message] : []) persisted = mergeSessionMessage(persisted, message);
      await act(async () => listener({ id, type: "event", method, payload: body }));
    },
  };
}

describe("useDesktopBridgeLifecycle", () => {
  it("does not allow notification navigation until the startup role has finished opening", async () => {
    let finish!: (result: boolean) => void;
    const initialOpen = new Promise<boolean>((resolve) => { finish = resolve; });
    const view = await mountLifecycle({ initialOpen });
    try {
      assert.deepEqual(view.openedRoles, ["mira"]);
      assert.equal(view.ready(), false);
      await act(async () => { finish(true); });
      assert.equal(view.ready(), true);
    } finally { await view.cleanup(); }
  });
  it("counts unread only for a proactive update that carries a desktop message", async () => {
    const view = await mountLifecycle({ viewKind: "settings" });
    try {
      const pushed = { id: "assistant-1", seq: 1, role: "assistant", content: "在吗", metadata: { proactive: true } };
      const summary = { key: "role:mira", created_at: "", updated_at: "", last_consolidated: 0, metadata: {} };
      await view.emit("session.updated", { session: summary, message: pushed, messages: [pushed] }, "proactive");
      assert.deepEqual(view.unreadCounts(), { mira: 1 });
      // A channel update keeps the proactive desktop message last but adds nothing new.
      await view.emit("session.updated", { session: summary, message: null, messages: [] }, "proactive");
      assert.deepEqual(view.unreadCounts(), { mira: 1 });
    } finally { await view.cleanup(); }
  });

  it("reloads an offline renderer once the main process reports the bridge ready again", async () => {
    const view = await mountLifecycle();
    try {
      view.healthRef.current = "offline";
      view.healthChanges.length = 0;
      view.invokedMethods.length = 0;
      view.openedRoles.length = 0;
      await view.emit("bridge.ready");
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      assert.deepEqual(view.healthChanges, ["connecting", "online"]);
      assert.equal(view.invokedMethods[0], "health");
      assert.deepEqual(view.openedRoles, ["mira"]);
      assert.deepEqual(view.feedback.messages("success"), ["连接已恢复"]);
    } finally { await view.cleanup(); }
  });

  it("leaves a bridge.ready alone while the renderer is already (re)connecting on its own", async () => {
    const view = await mountLifecycle();
    try {
      view.healthRef.current = "connecting";
      view.healthChanges.length = 0;
      view.invokedMethods.length = 0;
      await view.emit("bridge.ready");
      assert.deepEqual(view.healthChanges, []);
      assert.deepEqual(view.invokedMethods, []);
    } finally { await view.cleanup(); }
  });
});


for (const [method, payload] of [
  ["plugins.changed", { plugin_id: "demo", kind: "ui", generation: 1 }],
  ["plugins.reloaded", { plugin_ids: ["demo"], generation: 1 }],
] as const) {
  it(`refreshes plugin availability after ${method} without reloading roles`, async () => {
    const view = await mountLifecycle();
    try {
      const beforeRoles = view.roleReads();
      const beforeLists = view.invokedMethods.filter((invoked) => invoked === "plugins.list").length;
      await view.emit(method, payload);
      assert.equal(view.invokedMethods.filter((invoked) => invoked === "plugins.list").length, beforeLists + 1);
      assert.equal(view.roleReads(), beforeRoles);
    } finally { await view.cleanup(); }
  });
}


it("preserves the current supplement while trust activation refreshes runtime state", async () => {
  const view = await mountLifecycle();
  try {
    await view.beginTurn("supplement");
    await view.emit("chat.delta", { turn_id: "supplement", content_delta: "current reply" });
    const current = view.activeSessionRef.current;
    const beforeRoles = view.roleReads();
    const beforeClears = view.sendingClears();
    const beforeLists = view.invokedMethods.filter((method) => method === "plugins.list").length;
    for (const generation of [2, 3]) {
      await view.emit("runtime.applied", { generation, changed: true }, `trust-${generation}`);
    }
    assert.equal(view.roleReads(), beforeRoles + 2);
    assert.equal(view.invokedMethods.filter((method) => method === "plugins.list").length, beforeLists + 2);
    assert.equal(view.sendingClears(), beforeClears);
    assert.equal(view.activeSessionRef.current, current);
    await view.emit("chat.cancelled", { turn_id: "old-turn" });
    assert.deepEqual(view.completions, []);
    await view.emit("chat.delta", { turn_id: "supplement", content_delta: " continued" });
    assert.equal(view.activeSessionRef.current?.messages.at(-1)?.content, "current reply continued");
    assert.equal(view.activeSessionRef.current?.messages.at(-1)?.streaming, true);
    await view.emit("chat.done", { turn_id: "supplement" });
    assert.deepEqual(view.completions, ["supplement"]);
  } finally { await view.cleanup(); }
});
