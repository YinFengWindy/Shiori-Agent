import assert from "node:assert/strict";
import { test } from "node:test";
import { act, useRef, useState } from "react";
import { useLatestRef, type SessionPayload } from "@yinfengwindy/shiori-sdk";
import { deferred, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { BridgeResponse, DesktopApi } from "../../../src/bridge/shared";
import type { ClientRole, ClientSessionSnapshot } from "../../../../client/src/api/responses.generated";
import { useClientSessionSnapshot } from "../../../../client/src/session/useClientSessionSnapshot";
import { createFeedbackRecorder } from "../shared/testing/feedbackRecorder";
import { useSharedChatSession } from "./useSharedChatSession";
import { useDesktopSessionState } from "./useDesktopSessionState";
import { createDesktopClientApi } from "../client/desktopClientApi";

function role(id: string): ClientRole {
  return { id, name: id, description: "", system_prompt: "", background: "",
    profile: { version: 1, character: { profile: "", personality: "", behavior_rules: "", response_constraints: "", nickname: "" } },
    runtime_config: {}, memory_init_state: {}, plugin_state: {}, avatar: null, avatar_abs: null,
    chat_background: null, chat_background_abs: null, illustrations: [], illustrations_abs: [],
    asset_categories: [], asset_category_bindings: {}, created_at: "", updated_at: "" };
}
function snapshot(id: string): ClientSessionSnapshot {
  return {
    session: { key: `role:${id}`, created_at: "", updated_at: "", last_consolidated: 0, metadata: { role_id: id }, revision: 1 },
    page: { messages: [], limit: 50, has_more: false, oldest_seq: null, newest_seq: null,
      session_oldest_seq: null, session_newest_seq: null, total_count: 0, before_seq: null, next_before_seq: null, revision: 1 },
    revision: 1, epoch: "test-epoch", connection_id: "test-connection", watermark: 0, observed_watermark: 0, active_turn: null,
  };
}
function response(method: string, payload: BridgeResponse["payload"]): BridgeResponse {
  return { id: "request", type: "response", method, payload, error: null };
}

async function mountSession() {
  const requests: { roleId: string; result: ReturnType<typeof deferred<BridgeResponse>> }[] = [];
  const feedback = createFeedbackRecorder();
  const history: string[] = [];
  let instanceId = "test-instance";
  const invoke: DesktopApi["invoke"] = request => {
    if (request.method === "remote.status") return Promise.resolve(response(request.method, { instance_id: instanceId }));
    if (request.method === "roles.list") return Promise.resolve(response(request.method, { roles: [role("mira"), role("other")] }));
    assert.equal(request.method, "session.sync");
    const result = deferred<BridgeResponse>();
    requests.push({ roleId: String(request.payload.role_id), result });
    return result.promise;
  };
  const view = await mountTestComponent(null, { windowGlobals: { miraDesktop: { invoke } } });
  let controller!: ReturnType<typeof useDesktopSessionState>;
  let store!: ReturnType<typeof useSharedChatSession>;
  let selected = "", visibleSession: SessionPayload | null = null;
  function Harness() {
    const [activeRoleId, setActiveRoleId] = useState("mira");
    const [request] = useState(() => createDesktopClientApi().request);
    store = useSharedChatSession({ request, reportSendFailure: failure => feedback.reporter.error(failure.message) });
    const state = useClientSessionSnapshot(store);
    const activeRoleIdRef = useLatestRef(activeRoleId);
    selected = activeRoleId;
    visibleSession = state.sessions[activeRoleId] ?? null;
    controller = useDesktopSessionState({
      store, activeRoleIdRef, setActiveRoleId, feedback: feedback.reporter,
      mainViewRef: useLatestRef({ kind: "chat" as const }), openRoleRequestIdRef: useRef(0),
      applyRoleSnapshot: role => { setActiveRoleId(role.id); activeRoleIdRef.current = role.id; },
      buildNavigationEntry: (view, roleId = "") => ({ view, activeRoleId: roleId, settingsSection: "models", settingsSubsection: "" }),
      pushNavigationEntry: entry => history.push(entry.activeRoleId), replaceNavigationEntry: () => {},
    });
    return <div>{activeRoleId}:{visibleSession?.messages.at(-1)?.content ?? ""}</div>;
  }
  await view.render(<Harness />);
  await act(async () => { await store.refreshRoles(); });
  return { ...view, requests, history, feedback, get store() { return store; }, get controller() { return controller; },
    changeInstance: () => { instanceId = "different-instance"; },
    selected: () => selected, visibleSession: () => visibleSession };
}

test("a slow role open cannot redirect a newer selection, while both sessions remain in the shared store", async () => {
  const view = await mountSession();
  try {
    let first!: Promise<boolean>, second!: Promise<boolean>;
    await act(async () => { first = view.controller.openRole("mira"); });
    await act(async () => { second = view.controller.openRole("other"); });
    await act(async () => { view.requests[1]!.result.resolve(response("session.sync", snapshot("other"))); await second; });
    await act(async () => { view.requests[0]!.result.resolve(response("session.sync", snapshot("mira"))); await first; });
    assert.equal(await first, false);
    assert.equal(await second, true);
    assert.equal(view.selected(), "other");
    assert.equal(view.visibleSession(), view.store.readSession("other"));
    assert.ok(view.store.readSession("mira"));
    assert.deepEqual(view.history, ["other"]);
  } finally { await view.cleanup(); }
});

test("legacy desktop session actions publish through the same store snapshot that React renders", async () => {
  const view = await mountSession();
  try {
    let opening!: Promise<boolean>;
    await act(async () => { opening = view.controller.openRole("mira"); });
    await act(async () => { view.requests[0]!.result.resolve(response("session.sync", snapshot("mira"))); await opening; });
    await act(async () => view.controller.updateCommittedActiveSession(current => current && ({
      ...current, messages: [...current.messages, { id: "private-result", role: "assistant", content: "shared result" }],
    })));
    assert.equal(view.visibleSession(), view.store.readSession("mira"));
    assert.equal(view.container.textContent, "mira:shared result");
    await act(async () => view.store.setRoles(roles => roles.map(item => item.id === "mira" ? { ...item, name: "edited" } : item)));
    assert.equal(view.store.getSnapshot().roles.find(item => item.id === "mira")?.name, "edited");
  } finally { await view.cleanup(); }
});

test("a disconnected role open cannot navigate after its old response arrives", async () => {
  const view = await mountSession();
  try {
    let opening!: Promise<boolean>;
    await act(async () => { opening = view.controller.openRole("other"); });
    await act(async () => view.controller.resetSharedChat());
    await act(async () => { view.requests[0]!.result.resolve(response("session.sync", snapshot("other"))); await opening; });
    assert.equal(await opening, false);
    assert.deepEqual(view.history, []);
    assert.equal(view.store.readSession("other"), null);
  } finally { await view.cleanup(); }
});

test("a failed open on a new backend cannot restore the previous instance's role selection", async () => {
  const view = await mountSession();
  try {
    view.changeInstance();
    let opening!: Promise<boolean>;
    await act(async () => { opening = view.controller.openRole("other"); });
    await act(async () => {
      view.requests[0]!.result.resolve({ id: "missing-role", type: "response", method: "session.sync", payload: {},
        error: { code: "not_found", message: "此实例中没有该角色" } });
      await opening;
    });
    assert.equal(await opening, false);
    assert.equal(view.selected(), "");
    assert.equal(view.visibleSession(), null);
    assert.deepEqual(view.store.getSnapshot().roles, []);
  } finally { await view.cleanup(); }
});

test("superseding a message navigation while its role opens prevents late history writes", async () => {
  const view = await mountSession();
  try {
    let current = true;
    let opening!: Promise<boolean>;
    await act(() => { opening = view.controller.openRole("other", null, { isCurrent: () => current }); });
    current = false;
    await act(async () => { view.requests[0]!.result.resolve(response("session.sync", snapshot("other"))); await opening; });
    assert.equal(await opening, false);
    assert.deepEqual(view.history, []);
    assert.ok(view.store.readSession("other"), "the shared cache still reconciles valid response data");
  } finally { await view.cleanup(); }
});
