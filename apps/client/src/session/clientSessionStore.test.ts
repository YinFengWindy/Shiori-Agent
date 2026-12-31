/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { createClientApi } from "../api/clientApi";
import type { ClientMethod } from "../api/requests.generated";
import type { ClientMessage, ClientRole, ClientSessionSnapshot, ClientSessionSummary } from "../api/responses.generated";
import { findRetryableChatErrorKey } from "../chat/chatFailedTurn";
import { createClientSessionStore } from "./clientSessionStore";
import { OperationJournal } from "./operationJournal";
import type { ClientEventNotification } from "../api/clientEvents";

function storage(): Storage {
  const data = new Map<string, string>();
  return { get length() { return data.size; }, clear: () => data.clear(), getItem: key => data.get(key) ?? null,
    key: index => [...data.keys()][index] ?? null, removeItem: key => { data.delete(key); }, setItem: (key, value) => { data.set(key, value); } };
}
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  return { promise: new Promise<T>((yes, no) => { resolve = yes; reject = no; }), resolve, reject };
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function role(id: string): ClientRole {
  return { id, name: id, description: "", system_prompt: "", background: "", profile: { version: 1,
    character: { profile: "", personality: "", behavior_rules: "", response_constraints: "", nickname: "" } },
    runtime_config: {}, memory_init_state: {}, avatar: null, avatar_abs: null, chat_background: null, chat_background_abs: null,
    illustrations: [], illustrations_abs: [], asset_categories: [], asset_category_bindings: {}, plugin_state: {}, created_at: "", updated_at: "" };
}
function summary(id = "joye", revision = 1): ClientSessionSummary {
  return { key: `role:${id}`, created_at: "", updated_at: "", last_consolidated: 0, metadata: { role_id: id }, revision };
}
function snapshot(id = "joye", options: Partial<ClientSessionSnapshot> = {}): ClientSessionSnapshot {
  return { session: summary(id), page: { messages: [], limit: 50, has_more: false, oldest_seq: null, newest_seq: null,
    session_oldest_seq: null, session_newest_seq: null, total_count: 0, before_seq: null, next_before_seq: null, revision: 1 },
    revision: 1, epoch: "epoch-1", active_turn: null, connection_id: "connection-1", watermark: 0, observed_watermark: 0, ...options };
}
function harness(scope: () => string | Promise<string> = () => "instance:device") {
  const pending: Array<{ method: ClientMethod; payload: Record<string, unknown>; result: ReturnType<typeof deferred<unknown>>; handled: boolean }> = [];
  const local = storage();
  const api = createClientApi((method, payload) => {
    const result = deferred<unknown>();
    pending.push({ method, payload, result, handled: false });
    return result.promise;
  });
  const store = createClientSessionStore({ request: api.request, scope, storage: local });
  store.resetConnection({ connectionId: "connection-1", epoch: "epoch-1" });
  async function next(method: ClientMethod) {
    await tick();
    const item = pending.find(item => !item.handled && item.method === method);
    assert.ok(item, `expected ${method}; pending ${pending.filter(item => !item.handled).map(item => item.method)}`);
    item.handled = true;
    return { payload: item.payload,
      ok(payload: unknown) { item.result.resolve({ id: "request", type: "response", method, payload, error: null }); },
      fail(error: unknown) { item.result.resolve({ id: "request", type: "response", method, payload: {}, error }); },
      reject: item.result.reject };
  }
  async function open(options?: Partial<ClientSessionSnapshot>) {
    const work = store.sync("joye"), request = await next("session.sync");
    request.ok(snapshot("joye", options));
    assert.ok(await work);
  }
  return { store, local, pending, next, open, close: () => store.disconnect() };
}
function accepted(payload: Record<string, unknown>, id = "user-1") {
  return { found: true, operation_id: payload.operation_id, status: "running", turn_id: payload.turn_id, session: summary(),
    message: { id, seq: 1, role: "user", content: "hello", metadata: { client_message_id: payload.client_message_id } } };
}
const request = { content: "hello", attachments: [], replyTarget: null };

// These cases replace the desktop state-owner tests at the actual shared owner.
// They guard isolation, durable identity, cancellation and recovery, not rendering coverage.
test("trusted ready survives identify; old connection and authorization reads cannot replace the current state", async () => {
  const scope = deferred<string>();
  let identity: string | Promise<string> = scope.promise;
  const view = harness(() => identity);
  try {
    const oldIdentity = view.store.identify();
    await tick();
    view.store.resetConnection({ connectionId: "connection-2", epoch: "epoch-2" });
    identity = "second:device";
    assert.equal(await view.store.identify(), true);
    scope.resolve("first:device");
    assert.equal(await oldIdentity, false);
    assert.equal(view.store.getSnapshot().scope, "second:device");
    const loading = view.store.sync("joye"), old = await view.next("session.sync");
    view.store.resetConnection({ connectionId: "connection-3", epoch: "epoch-3" });
    old.ok(snapshot("joye", { connection_id: "connection-2", epoch: "epoch-2" }));
    assert.equal(await loading, null);
    const current = view.store.sync("joye"), fresh = await view.next("session.sync");
    view.store.resetConnection({ connectionId: "connection-3", epoch: "epoch-3" });
    fresh.ok(snapshot("joye", { connection_id: "connection-3", epoch: "epoch-3", active_turn: { turn_id: "live", status: "running" } }));
    assert.ok(await current);
    assert.equal(view.store.receive({ method: "chat.delta", connection_id: "connection-3", epoch: "epoch-3", watermark: 1,
      payload: { session_key: "role:joye", turn_id: "live", content_delta: "visible", thinking_delta: "reason" } }), true);
    assert.equal(view.store.readSession("joye")?.messages.at(-1)?.content, "visible");
    assert.equal(view.store.readSession("joye")?.messages.at(-1)?.reasoning_content, "reason");
  } finally { view.close(); }
});

test("one connection cursor advances for catalog and unopened-role events, ignoring private and old-connection events", async () => {
  const view = harness();
  try {
    await view.open({ active_turn: { turn_id: "live", status: "running" } });
    const event = (method: string, watermark: number, payload: Record<string, unknown>, connection = "connection-1") =>
      ({ method, watermark, payload, connection_id: connection, epoch: "epoch-1" });
    assert.equal(view.store.receive(event("roles.updated", 1, {})), true);
    assert.equal(view.store.receive(event("chat.delta", 2, { session_key: "role:unopened", turn_id: "other", content_delta: "", thinking_delta: "" })), true);
    assert.equal(view.store.receive(event("plugins.changed", 900, {})), false);
    assert.equal(view.store.receive(event("chat.delta", 99, { session_key: "role:joye", turn_id: "live", content_delta: "old", thinking_delta: "" }, "old")), false);
    assert.equal(view.store.receive(event("chat.delta", 3, { session_key: "role:joye", turn_id: "live", content_delta: "hello", thinking_delta: "" })), true);
    await tick();
    assert.equal(view.pending.length, 1, "unopened roles must not create a false gap in the next loaded role");
    assert.equal(view.store.receive(event("roles.updated", 5, {})), true);
    const repair = await view.next("session.sync");
    repair.ok(snapshot("joye", { watermark: 5, observed_watermark: 5 }));
    await tick();
    assert.equal(view.store.receive(event("roles.updated", 5, {})), false);
  } finally { view.close(); }
});

test("business subscribers share chat admission and are notified when a snapshot overtakes their unread events", async () => {
  const view = harness();
  const received: ClientEventNotification[] = [];
  const off = view.store.subscribeEvents(notification => received.push(notification));
  const event = (watermark: number) => ({ method: "roles.updated", payload: {}, connection_id: "connection-1", epoch: "epoch-1", watermark });
  try {
    await view.open();
    view.store.resetConnection({ connectionId: "connection-1", epoch: "epoch-1" });
    assert.equal(received.length, 0, "repeated ready must preserve the active cursor and domain reads");
    assert.equal(view.store.receive(event(1)), true);
    assert.equal(view.store.receive({ ...event(900), method: "plugins.changed" }), false);
    assert.equal(view.store.receive({ ...event(2), payload: { private_config: "must not pass" } }), false);
    assert.equal(view.store.receive(event(2)), true);
    assert.deepEqual(received.filter(item => item.type === "event").map(item => item.event.watermark), [1, 2]);
    const reading = view.store.sync("joye"), response = await view.next("session.sync");
    response.ok(snapshot("joye", { watermark: 6, observed_watermark: 6 }));
    await reading;
    assert.deepEqual(received.at(-1), { type: "resync", reason: "snapshot" });
    assert.equal(view.store.receive(event(5)), false, "snapshot and event admission must share the same cursor");
    assert.equal(view.store.receive(event(6)), false);
    assert.equal(view.store.receive(event(8)), true);
    assert.deepEqual(received.slice(-2), [{ type: "resync", reason: "gap" }, { type: "event", event: event(8) }]);
    view.store.disconnect();
    assert.deepEqual(received.at(-1), { type: "disconnected" });
    view.store.resetConnection({ connectionId: "connection-2", epoch: "epoch-2" });
    assert.deepEqual(received.at(-1), { type: "resync", reason: "connection" });
    assert.equal(view.store.receive(event(9)), false);
    assert.equal(view.store.receive({ ...event(1), connection_id: "connection-2", epoch: "epoch-2" }), true);
    view.store.revoke();
    assert.deepEqual(received.at(-1), { type: "revoked" });
    assert.equal(view.store.getSnapshot().scope, "");
  } finally { off(); view.close(); }
});

test("a stale page cannot resurrect messages after a new revision or role removal", async () => {
  const view = harness();
  try {
    const base = snapshot();
    await view.open({ page: { ...base.page, has_more: true, next_before_seq: 10, messages: [{ id: "u10", seq: 10, role: "user", content: "new" }] } });
    const paging = view.store.loadOlder("joye"), page = await view.next("session.messagesPage");
    const syncing = view.store.sync("joye"), refresh = await view.next("session.sync");
    refresh.ok(snapshot("joye", { revision: 2, session: summary("joye", 2), page: { ...base.page, revision: 2 } }));
    await syncing;
    page.ok({ session: summary(), page: { ...base.page, messages: [{ id: "deleted", seq: 1, role: "user", content: "old" }] } });
    assert.equal(await paging, false);
    assert.deepEqual(view.store.readSession("joye")?.messages, []);
    view.store.setRoles([role("joye")]);
    const deleting = view.store.sync("joye"), removed = await view.next("session.sync");
    view.store.removeRole("joye");
    removed.ok(snapshot());
    assert.equal(await deleting, null);
    assert.equal(view.store.readSession("joye"), null);
  } finally { view.close(); }
});

test("unknown send outcomes keep the journal and reuse the same IDs only on an explicit retry", async () => {
  const view = harness();
  try {
    await view.open();
    const sending = view.store.send("joye", request), first = await view.next("chat.send");
    first.fail({ code: "invalid_request", message: "failure after persistence" });
    const lookup = await view.next("chat.operation");
    lookup.ok({ found: false, operation_id: first.payload.operation_id });
    assert.equal(await sending, false);
    const journal = new OperationJournal(view.local);
    assert.equal(journal.list("instance:device").length, 1);
    assert.equal(view.store.readSession("joye")?.messages.length, 1);
    const recovery = view.store.sync("joye"), read = await view.next("session.sync");
    read.ok(snapshot());
    const receipt = await view.next("chat.operation");
    receipt.ok({ found: false, operation_id: first.payload.operation_id });
    assert.ok(await recovery);
    assert.match(view.store.getSnapshot().errors.joye ?? "", /尚未确认接纳/);
    assert.equal(journal.list("instance:device").length, 1);
    const retrying = view.store.send("joye", request), retry = await view.next("chat.send");
    assert.deepEqual(retry.payload, first.payload);
    retry.ok({ ...accepted(retry.payload), status: "completed" });
    assert.equal(await retrying, true);
    assert.equal(journal.list("instance:device").length, 0);
    assert.deepEqual(view.store.readSession("joye")?.messages.map(message => message.id), ["user-1"]);
  } finally { view.close(); }
});

test("successful current reads settle their old read error but preserve a newer error with the same text", async () => {
  const view = harness();
  try {
    await view.open();
    view.store.setRoles([role("joye")]);
    const reading = view.store.sync("joye"), failed = await view.next("session.sync");
    failed.fail({ code: "internal_error", message: "temporary read failure" });
    assert.equal(await reading, null);
    assert.equal(view.store.getSnapshot().errors.joye, "temporary read failure");
    view.store.disconnect();
    view.store.resetConnection({ connectionId: "connection-1", epoch: "epoch-1" });
    await view.open();
    assert.equal(view.store.getSnapshot().errors.joye, undefined);

    const failingAgain = view.store.sync("joye"), failedAgain = await view.next("session.sync");
    failedAgain.fail({ code: "internal_error", message: "same diagnostic" });
    await failingAgain;
    const recovered = view.store.sync("joye"), recovery = await view.next("session.sync");
    view.store.report("same diagnostic", "joye");
    recovery.ok(snapshot());
    assert.ok(await recovered);
    assert.equal(view.store.getSnapshot().errors.joye, "same diagnostic");
  } finally { view.close(); }
});

test("a failed turn survives rejected and uncertain retry, then retires after the same user succeeds", async () => {
  const view = harness();
  const user: ClientMessage = { id: "u1", seq: 1, role: "user", content: "hello" };
  const page = { ...snapshot().page, messages: [user] };
  try {
    await view.open({ page, active_turn: { turn_id: "failed", status: "running" } });
    assert.equal(view.store.receive({ method: "chat.error", connection_id: "connection-1", epoch: "epoch-1", watermark: 1,
      payload: { session_key: "role:joye", turn_id: "failed", message: "old failure" } }), true);
    const afterFailure = await view.next("session.sync");
    afterFailure.ok(snapshot("joye", { page, watermark: 1, observed_watermark: 1 }));
    await tick();
    const errorKey = () => findRetryableChatErrorKey(view.store.readSession("joye")!.messages);
    const rejected = view.store.retry("joye", errorKey()), rejection = await view.next("chat.retry");
    rejection.fail({ code: "invalid_request", message: "retry rejected", details: { request_outcome: "rejected" } });
    const rejectedSync = await view.next("session.sync");
    rejectedSync.ok(snapshot("joye", { page, watermark: 1, observed_watermark: 1 }));
    assert.equal(await rejected, false);
    await view.open({ page, watermark: 1, observed_watermark: 1 });
    assert.equal(view.store.readSession("joye")?.messages.at(-1)?.content, "old failure");

    const uncertain = view.store.retry("joye", errorKey()), lost = await view.next("chat.retry");
    lost.reject(new Error("acknowledgement lost"));
    const reconcile = await view.next("session.sync");
    reconcile.ok(snapshot("joye", { page, watermark: 1, observed_watermark: 1 }));
    assert.equal(await uncertain, false);
    assert.equal(view.store.readSession("joye")?.messages.at(-1)?.content, "old failure");
    assert.match(view.store.getSnapshot().errors.joye ?? "", /重试结果尚未确认/);

    const retrying = view.store.retry("joye", errorKey()), retry = await view.next("chat.retry");
    retry.ok({ session: summary(), message: user, turn_id: retry.payload.turn_id, events: [] });
    assert.equal(await retrying, true);
    assert.equal(view.store.receive({ method: "chat.done", connection_id: "connection-1", epoch: "epoch-1", watermark: 2,
      payload: { session_key: "role:joye", role_id: "joye", turn_id: retry.payload.turn_id, reply: "successful retry", thinking: null,
        tools_used: [], total_tokens: 10, thinking_duration_ms: 0 } }), true);
    const done = await view.next("session.sync");
    assert.equal(typeof retry.payload.turn_id, "string");
    const turnId = String(retry.payload.turn_id);
    done.ok(snapshot("joye", { watermark: 2, observed_watermark: 2, page: { ...page,
      messages: [user, { id: "a1", seq: 2, role: "assistant", content: "successful retry", metadata: { turn_id: turnId } }] } }));
    await tick();
    assert.deepEqual(view.store.readSession("joye")?.messages.map(message => message.role), ["user", "assistant"]);
    assert.equal(view.pending.filter(item => item.method === "chat.send").length, 0);
  } finally { view.close(); }
});

test("definite rejection rolls back only its own optimistic row and preserves the SDK diagnostic", async () => {
  const view = harness();
  try {
    await view.open();
    const sending = view.store.send("joye", request), send = await view.next("chat.send");
    send.fail({ code: "invalid_request", message: "附件已失效", details: { request_outcome: "rejected", role_id: "joye" } });
    const lookup = await view.next("chat.operation");
    lookup.ok({ found: false, operation_id: send.payload.operation_id });
    assert.equal(await sending, false);
    assert.deepEqual(view.store.readSession("joye")?.messages, []);
    assert.equal(view.local.length, 0);
    assert.equal(view.store.getSnapshot().errors.joye, "附件已失效");
    assert.equal(view.store.getSnapshot().turns.joye, undefined);
  } finally { view.close(); }
});

test("cancel publishes cancelling immediately and applies its partial reply only to the source role", async () => {
  const view = harness();
  try {
    await view.open();
    const sending = view.store.send("joye", request), send = await view.next("chat.send");
    send.ok(accepted(send.payload));
    await sending;
    const cancelling = view.store.cancel("joye"), cancel = await view.next("chat.cancel");
    assert.equal(view.store.getSnapshot().turns.joye?.cancelling, true);
    view.store.observeRole("other");
    cancel.ok({ status: "interrupted", session_key: "role:joye", turn_id: send.payload.turn_id, message: "", session: summary(),
      message_payload: { id: "partial", seq: 2, role: "assistant", content: "partial", metadata: { turn_id: send.payload.turn_id } } });
    assert.equal(await cancelling, true);
    assert.equal(view.store.getSnapshot().turns.joye, undefined);
    assert.equal(view.store.readSession("joye")?.messages.at(-1)?.id, "partial");
    assert.equal(view.store.readSession("other"), null);
  } finally { view.close(); }
});

test("failed-turn retry keeps one persisted user row and cannot restore an old error after a newer turn starts", async () => {
  const view = harness();
  try {
    await view.open();
    view.store.updateSession("joye", current => current && { ...current, messages: [
      { id: "u1", seq: 1, role: "user", content: "hello" }, { role: "error", content: "failed" },
    ] });
    const retrying = view.store.retry("joye", findRetryableChatErrorKey(view.store.readSession("joye")!.messages));
    const retry = await view.next("chat.retry");
    assert.equal(retry.payload.user_message_id, "u1");
    const newer = view.store.send("joye", request), send = await view.next("chat.send");
    retry.fail({ code: "invalid_request", message: "old retry failure", details: { request_outcome: "rejected" } });
    assert.equal(await retrying, false);
    assert.equal(view.store.getSnapshot().turns.joye?.turnId, send.payload.turn_id);
    assert.equal(view.store.getSnapshot().errors.joye, undefined);
    assert.equal(view.store.readSession("joye")?.messages.filter(message => message.id === "u1").length, 1);
    send.ok(accepted(send.payload, "u2"));
    await newer;
    assert.equal(view.pending.filter(item => item.method === "chat.send").length, 1);
  } finally { view.close(); }
});

test("a durable update during the final bounded snapshot is recovered after a cooldown", async () => {
  const view = harness();
  try {
    await view.open();
    const updating = view.store.sync("joye"), first = await view.next("session.sync");
    first.ok(snapshot("joye", { watermark: 0, observed_watermark: 1 }));
    const second = await view.next("session.sync");
    const appended: ClientMessage = { id: "new", seq: 1, role: "assistant", content: "after second read" };
    view.store.receive({ method: "session.updated", connection_id: "connection-1", epoch: "epoch-1", watermark: 1,
      payload: { session: summary(), session_key: "role:joye", role_id: "joye", message: appended, messages: [appended], change: "message_appended" } });
    second.ok(snapshot());
    await updating;
    assert.equal(view.pending.filter(item => item.method === "session.sync").length, 3, "only two immediate recovery reads");
    await wait(125);
    const scheduled = await view.next("session.sync");
    scheduled.ok(snapshot("joye", { watermark: 1, observed_watermark: 1, page: { ...snapshot().page, messages: [appended] } }));
    await tick();
    assert.equal(view.store.readSession("joye")?.messages.at(-1)?.id, "new");
  } finally { view.close(); }
});

test("unread counts only new proactive assistant messages and no-op selectors retain their snapshot", async () => {
  const view = harness();
  try {
    await view.store.identify();
    view.store.setRoles([role("joye")]);
    const before = view.store.getSnapshot();
    view.store.setRoles(roles => roles); view.store.observeRole("");
    assert.equal(view.store.getSnapshot(), before);
    const message: ClientMessage = { id: "proactive", role: "assistant", content: "hello", metadata: { proactive: true } };
    const update = (watermark: number, change: string, messages: ClientMessage[]) => ({ method: "session.updated", connection_id: "connection-1", epoch: "epoch-1", watermark,
      payload: { session: summary(), session_key: "role:joye", role_id: "joye", message: messages.at(-1) ?? null, messages, change } });
    view.store.receive(update(1, "metadata_updated", [message]));
    assert.deepEqual(view.store.getSnapshot().unreadCounts, {});
    view.store.receive(update(2, "message_appended", [message]));
    view.store.receive(update(2, "message_appended", [message]));
    assert.equal(view.store.getSnapshot().unreadCounts.joye, 1);
    view.store.observeRole("joye", true);
    assert.equal(view.store.getSnapshot().unreadCounts.joye, 0);
    view.store.removeRole("joye");
    assert.equal(view.store.getSnapshot().unreadCounts.joye, undefined);
  } finally { view.close(); }
});


test("around merges the current live rows, preserves render identity and the older cursor, and rejects obsolete revisions", async () => {
  const view = harness();
  try {
    const base = snapshot();
    await view.open({ page: { ...base.page, messages: [{id:"recent",seq:20,role:"user",content:"recent"}], has_more:true,next_before_seq:20,oldest_seq:20 }, active_turn:{turn_id:"live",status:"running"} });
    const around = view.store.loadAround("joye", "old"), response = await view.next("session.messagesAround");
    view.store.updateSession("joye", current => current ? { ...current, messages: current.messages.map(row=>({...row,render_id:"stable"})) } : current);
    view.store.receive({method:"chat.delta",connection_id:"connection-1",epoch:"epoch-1",watermark:1,payload:{session_key:"role:joye",turn_id:"live",content_delta:"stream",thinking_delta:""}});
    response.ok({role_id:"joye",epoch:"epoch-1",revision:1,session:summary(),around:{session_key:"role:joye",target_message_id:"old",messages:[{id:"old",seq:2,role:"assistant",content:"old"},{id:"recent",seq:20,role:"user",content:"recent"}],has_more_before:true,has_more_after:true,oldest_seq:2,newest_seq:20,total_count:20,context:8}});
    assert.equal(await around,"loaded");
    assert.equal(view.store.readSession("joye")?.pagination?.next_before_seq,20);
    assert.equal(view.store.readSession("joye")?.messages.find(row=>row.id==="recent")?.render_id,"stable");
    assert.equal(view.store.readSession("joye")?.messages.at(-1)?.content,"stream");
    const stale = view.store.loadAround("joye","removed"), old = await view.next("session.messagesAround");
    old.ok({role_id:"joye",epoch:"epoch-1",revision:0,session:summary("joye",0),around:{session_key:"role:joye",target_message_id:"removed",messages:[{id:"removed",seq:1,role:"user",content:"undone"}],has_more_before:false,has_more_after:true,oldest_seq:1,newest_seq:1,total_count:20,context:8}});
    assert.equal(await stale,"stale");
    assert.equal(view.store.readSession("joye")?.messages.some(row=>row.id==="removed"),false);
    assert.equal(view.pending.filter(item=>item.method==="session.sync").length,1,"around owner never starts a second retry budget");
  } finally { view.close(); }
});

test("context notifications reach domain subscribers without entering the unknown-turn buffer or starting chat sync", async () => {
  const view = harness();
  try {
    await view.open();
    const notifications: ClientEventNotification[]=[];
    view.store.subscribeEvents(event=>notifications.push(event));
    assert.equal(view.store.receive({method:"chat.context.updated",connection_id:"connection-1",epoch:"epoch-1",watermark:1,payload:{scope:"user",role_id:"joye",session_key:"role:joye",context_key:"user",busy:true}}),true);
    await tick();
    assert.equal(view.pending.length,1);
    assert.equal(notifications.at(-1)?.type,"event");
    assert.deepEqual(view.store.getSnapshot().turns,{});
  } finally { view.close(); }
});


test("a local quote preserves its visible content without sending a synthetic DOM key as persisted identity",async()=>{
 const view=harness(); try {
  await view.open();
  const work=view.store.send("joye",{content:"quoted",attachments:[],replyTarget:{messageId:"",messageKey:"assistant-0",content:"streaming",sender:"Joye",preview:"streaming"}});
  const wire=await view.next("chat.send");
  assert.equal("reply_to_message_id" in wire.payload,false);
  assert.equal(wire.payload.reply_to_content,"streaming");
  wire.ok(accepted(wire.payload)); assert.equal(await work,true);
 } finally {view.close();}
});

for (const deliveredBeforeRetry of [true, false]) {
  test(`proactive reply retires failed turn ${deliveredBeforeRetry ? "on update" : "after retry rejection"}`, async () => {
    const view = harness();
    const user: ClientMessage = { id: "u1", seq: 1, role: "user", content: "hello" };
    const page = { ...snapshot().page, messages: [user] };
    const advanced = { ...page, messages: [user, { id: "p1", seq: 2, role: "assistant" as const, content: "在吗？" }] };
    try {
      await view.open({ page, active_turn: { turn_id: "failed", status: "running" } });
      view.store.receive({ method: "chat.error", connection_id: "connection-1", epoch: "epoch-1", watermark: 1,
        payload: { session_key: "role:joye", turn_id: "failed", message: "old failure" } });
      (await view.next("session.sync")).ok(snapshot("joye", { page, watermark: 1, observed_watermark: 1 }));
      await tick();
      const key = findRetryableChatErrorKey(view.store.readSession("joye")!.messages);
      assert.ok(key);
      if (deliveredBeforeRetry) {
        view.store.receive({ method: "session.updated", connection_id: "connection-1", epoch: "epoch-1", watermark: 2,
          payload: { session: summary(), session_key: "role:joye", role_id: "joye", message: advanced.messages[1], messages: [advanced.messages[1]], change: "message_appended" } });
        (await view.next("session.sync")).ok(snapshot("joye", { page: advanced, watermark: 2, observed_watermark: 2 }));
        await tick();
      } else {
        const retrying = view.store.retry("joye", key);
        (await view.next("chat.retry")).fail({ code: "invalid_request", message: "只能重试最近一次失败的回合", details: { request_outcome: "rejected" } });
        (await view.next("session.sync")).ok(snapshot("joye", { page: advanced, watermark: 2, observed_watermark: 2 }));
        assert.equal(await retrying, false);
      }
      assert.deepEqual(view.store.readSession("joye")!.messages.map(message => message.id), ["u1", "p1"]);
      assert.equal(findRetryableChatErrorKey(view.store.readSession("joye")!.messages), "");
      await view.open({ page: advanced, watermark: 2, observed_watermark: 2 });
      assert.deepEqual(view.store.readSession("joye")!.messages.map(message => message.id), ["u1", "p1"]);
    } finally { view.close(); }
  });
}

test("viewing a chat does not read unseen sequenced rows; partial reads only clear through the rendered row", async () => {
  const h = harness();
  try {
    await h.open();
    const rows = [0, 3].map(seq => ({ id: `role:joye:${seq}`, seq, role: "assistant", content: "private text", timestamp: `t${seq}` }));
    h.store.observeRole("joye", true);
    h.store.receive({ method: "session.updated", connection_id: "connection-1", epoch: "epoch-1", watermark: 1,
      payload: { session: summary("joye", 2), session_key: "role:joye", role_id: "joye", change: "message_appended", message: rows[1], messages: rows } });
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 2);
    const reload = await h.next("session.sync");
    reload.ok(snapshot("joye", { watermark: 1, observed_watermark: 1, revision: 2, page: { ...snapshot().page, messages: rows } }));
    await tick();
    const seen = h.store.readSession("joye")!.messages[0];
    h.store.reportRead("joye", "role:joye", seen);
    const first = await h.next("notifications.read");
    assert.deepEqual(first.payload, { role_id: "joye", session_key: "role:joye", message_id: rows[0].id, timestamp: "t0" });
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 1);
    const progress = { role_id: "joye", session_key: "role:joye", generation: "g", created_at: "", read_through_seq: 0 };
    first.ok(progress);
    h.store.receive({ method: "notifications.changed", connection_id: "connection-1", epoch: "epoch-1", watermark: 2,
      payload: { ...progress, read_through_seq: 3 } });
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 0);
  } finally { h.close(); }
});

function replyEvents(store: ReturnType<typeof createClientSessionStore>) {
  let watermark = 0;
  const rows = [1, 2].map(seq => ({ id: `m${seq}`, seq, role: "assistant", content: `reply ${seq}`, timestamp: `t${seq}` }));
  function receive(method: string, payload: Record<string, unknown>) {
    assert.equal(store.receive({ method, connection_id: "connection-1", epoch: "epoch-1", watermark: ++watermark, payload }), true);
  }
  return {
    rows,
    append(messages: ClientMessage[], created_at = "") {
      receive(messages.length === 1 ? "chat.message" : "session.updated", {
        session: { ...summary(), created_at }, session_key: "role:joye", role_id: "joye", turn_id: "turn",
        change: "message_appended", message: messages.at(-1), messages,
      });
    },
    read(seq: number, generation = "g", created_at = "") {
      receive("notifications.changed", { role_id: "joye", session_key: "role:joye", generation, created_at, read_through_seq: seq });
    },
  };
}

for (const source of ["remote", "local"] as const) {
  test(`a ${source} partial read between chat.message deliveries survives the complete session.updated projection`, async () => {
    const h = harness();
    try {
      if (source === "local") await h.open(); else await h.store.identify();
      const { rows, append, read } = replyEvents(h.store);
      append([rows[0]]);
      assert.equal(h.store.getSnapshot().unreadCounts.joye, 1);
      if (source === "local") {
        const sync = await h.next("session.sync");
        sync.ok(snapshot("joye", { watermark: 1, observed_watermark: 1, page: { ...snapshot().page, messages: [rows[0]] } }));
        await tick();
        h.store.reportRead("joye", "role:joye", h.store.readSession("joye")!.messages[0]);
      } else read(1);
      assert.equal(h.store.getSnapshot().unreadCounts.joye, 0);
      append([rows[1]]);
      assert.equal(h.store.getSnapshot().unreadCounts.joye, 1);
      append(rows);
      assert.equal(h.store.getSnapshot().unreadCounts.joye, 1);
      read(2);
      read(1);
      append(rows);
      assert.equal(h.store.getSnapshot().unreadCounts.joye, 0, "older progress must not move the cursor backwards");
    } finally { h.close(); }
  });
}

test("progress before the first projection is scoped to one session lifetime and grant", async () => {
  let identity = "one:device";
  const h = harness(() => identity);
  try {
    await h.store.identify();
    const { rows, append, read } = replyEvents(h.store);
    read(1, "g", "first");
    append(rows, "first");
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 1);
    read(2, "g", "first");
    append([rows[0]], "rebuilt");
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 1, "a recreated unopened session starts with its own rows");
    read(2, "old", "rebuilt");
    read(1, "new", "rebuilt");
    append(rows, "rebuilt");
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 1, "a new notification generation has an independent cursor");
    read(2, "new", "rebuilt");
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 0);
    h.store.retainRoles([]);
    append([rows[0]], "rebuilt");
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 1);
    read(1, "new", "rebuilt");
    identity = "two:device";
    await h.store.identify();
    append([rows[0]], "rebuilt");
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 1);
    read(1, "new", "rebuilt");
    h.store.revoke();
    h.store.resetConnection({ connectionId: "connection-1", epoch: "epoch-1" });
    await h.store.identify();
    append([rows[0]], "rebuilt");
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 1);
  } finally { h.close(); }
});

test("a remote receipt without a chat projection cannot suppress a same-ID replacement after reconnect", async () => {
  const h = harness();
  try {
    await h.store.identify();
    h.store.setRoles([{ ...role("joye"), created_at: "old role" }]);
    const { read, rows } = replyEvents(h.store);
    read(10, "old", "old chat");
    h.store.disconnect();
    h.store.resetConnection({ connectionId: "next", epoch: "epoch-1" });
    await h.store.identify();
    h.store.setRoles([{ ...role("joye"), created_at: "new role" }]);
    h.store.receive({ method: "session.updated", connection_id: "next", epoch: "epoch-1", watermark: 1,
      payload: { session: { ...summary(), created_at: "new chat" }, session_key: "role:joye", role_id: "joye",
        change: "message_appended", message: rows[1], messages: rows } });
    assert.equal(h.store.getSnapshot().unreadCounts.joye ?? 0, 2);
  } finally { h.close(); }
});

test("a rebuilt session's first unread survives the old visible row and the replacement snapshot", async () => {
  const h = harness();
  try {
    const { rows, append, read } = replyEvents(h.store);
    await h.open({ page: { ...snapshot().page, messages: [rows[1]] } });
    const stale = h.store.readSession("joye")!.messages[0];
    h.store.reportRead("joye", "role:joye", stale);
    append([rows[0]], "rebuilt");
    h.store.reportRead("joye", "role:joye", stale);
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 1);
    const sync = await h.next("session.sync");
    sync.ok(snapshot("joye", { session: { ...summary(), created_at: "rebuilt" }, watermark: 1, observed_watermark: 1,
      page: { ...snapshot().page, messages: [rows[0]] } }));
    await tick();
    assert.equal(h.store.readSession("joye")!.created_at, "rebuilt");
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 1);
    read(1, "g", "rebuilt");
    assert.equal(h.store.getSnapshot().unreadCounts.joye, 0);
  } finally { h.close(); }
});

test("an offline read survives reconnect in its own grant; old completion cannot discard a newer receipt", async () => {
  let scope = "one:device";
  const h = harness(() => scope);
  try {
    const messages = [1, 2].map(seq => ({ id: `row:${seq}`, seq, role: "assistant", content: "do not persist me", timestamp: String(seq) }));
    await h.open({ page: { ...snapshot().page, messages } });
    const rows = h.store.readSession("joye")!.messages;
    h.store.reportRead("joye", "role:joye", rows[0]);
    const stale = await h.next("notifications.read");
    h.store.disconnect();
    h.store.reportRead("joye", "role:joye", rows[1]);
    stale.ok({ role_id: "joye", session_key: "role:joye", generation: "g", created_at: "", read_through_seq: 1 });
    await tick();
    assert.equal(h.local.length, 1);
    assert.doesNotMatch(h.local.getItem(h.local.key(0)!)!, /do not persist me/);
    scope = "two:device";
    await h.store.identify();
    assert.equal(h.pending.filter(item => !item.handled).length, 0);
    scope = "one:device";
    await h.store.identify();
    const latest = await h.next("notifications.read");
    assert.equal(latest.payload.message_id, "row:2");
    latest.ok({ role_id: "joye", session_key: "role:joye", generation: "g", created_at: "", read_through_seq: 2 });
    await tick();
    assert.equal(h.local.length, 0);
  } finally { h.close(); }
});
