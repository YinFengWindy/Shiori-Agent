import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionPayload } from "@yinfengwindy/shiori-sdk";
import { deferred, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { BridgeResponse, DesktopApi } from "../../../src/bridge/shared";
import { createClientSessionStore } from "../../../../client/src/session/clientSessionStore";
import { createDesktopSessionPaginationController } from "./useDesktopSessionPagination";

function session(roleId: string): SessionPayload {
  return { key: `role:${roleId}`, metadata: { role_id: roleId }, created_at: "", updated_at: "", last_consolidated: 0,
    messages: [{ id: `${roleId}:10`, seq: 10, role: "assistant", content: "最新消息" }] };
}
async function fixture() {
  const view = await mountTestComponent(null);
  const store = createClientSessionStore({ scope: () => "test-instance:local", storage: window.localStorage,
    request: async () => { throw new Error("search positioning uses its existing private request"); } });
  await store.identify();
  store.updateSession("mira", () => session("mira"));
  const activeRoleIdRef = { current: "mira" }, generationRef = { current: 0 };
  const requests: { request: Parameters<DesktopApi["invoke"]>[0]; pending: ReturnType<typeof deferred<BridgeResponse>> }[] = [];
  const errors: string[] = [];
  const controller = createDesktopSessionPaginationController({
    store, activeRoleIdRef, generationRef, reportError: message => errors.push(message),
    invoke: request => { const pending = deferred<BridgeResponse>(); requests.push({ request, pending }); return pending.promise; },
  });
  return { ...view, store, activeRoleIdRef, controller, requests, errors };
}
function around(messageId = "mira:2"): BridgeResponse {
  return { id: "around", type: "response", method: "session.messagesAround", error: null, payload: { around: {
    session_key: "role:mira", target_message_id: messageId,
    messages: [{ id: messageId, seq: 2, role: "user", content: "搜索命中" }],
  } } };
}

test("search positioning merges its bounded context into the shared session without losing its tail", async () => {
  const f = await fixture();
  try {
    const loading = f.controller.loadMessagesAround(" mira:2 ");
    assert.deepEqual(f.requests[0]!.request.payload, { message_id: "mira:2", context: 8 });
    f.requests[0]!.pending.resolve(around());
    assert.equal(await loading, true);
    assert.deepEqual(f.store.readSession("mira")?.messages.map(item => item.id), ["mira:2", "mira:10"]);
  } finally { f.store.disconnect(); await f.cleanup(); }
});

test("late search context cannot write after navigation or show its failure in the next role", async () => {
  const f = await fixture();
  try {
    const loading = f.controller.loadMessagesAround("mira:2");
    f.controller.invalidateSessionPagination();
    f.activeRoleIdRef.current = "other";
    f.store.updateSession("other", () => session("other"));
    f.requests[0]!.pending.reject(new Error("old search failed"));
    assert.equal(await loading, false);
    assert.deepEqual(f.store.readSession("other")?.messages.map(item => item.id), ["other:10"]);
    assert.deepEqual(f.errors, []);
  } finally { f.store.disconnect(); await f.cleanup(); }
});

test("a mismatched search response leaves the shared session intact and reports its failure", async () => {
  const f = await fixture();
  try {
    const before = f.store.readSession("mira");
    const loading = f.controller.loadMessagesAround("mira:2");
    f.requests[0]!.pending.resolve(around("mira:3"));
    assert.equal(await loading, false);
    assert.equal(f.store.readSession("mira"), before);
    assert.deepEqual(f.errors, ["历史消息定位响应无效"]);
  } finally { f.store.disconnect(); await f.cleanup(); }
});
