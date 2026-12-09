import assert from "node:assert/strict";
import { test } from "node:test";
import { createModelRegistration } from "./modelRegistration";
import { settingsHarness, testSettings } from "./settingsTestHarness";
import { createClientLeaveGuard } from "../navigation/clientLeaveGuard";

test("leaving the client waits for a pending settings write and discards an unknown result without replaying it", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { controller, next, pending } = await settingsHarness();
  const guard = createClientLeaveGuard(() => ({ lifetime: "client", editorSources: [controller.editorSource] }));
  const unsubscribe = controller.subscribe(guard.invalidate);
  let left = 0;
  try {
    controller.updateDraft(draft => ({ ...draft, advanced: { ...draft.advanced, max_tokens: 2000 } }));
    const leaving = guard.request({ retainedEditors: [], commit: () => { left++; } });
    assert.equal(guard.getSnapshot()?.pending, true);
    assert.equal(await guard.confirmLeave(), false);
    assert.equal(left, 0);
    t.mock.timers.tick(400);
    const write = await next("settings.apply");
    assert.equal(await guard.confirmLeave(), false, "an in-flight write must finish before discarding its local owner");
    write.reject(new Error("response lost"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(guard.getSnapshot()?.pending, false);
    assert.equal(guard.getSnapshot()?.unknown, true);
    guard.cancelLeave();
    assert.equal(await leaving, false);
    assert.equal(controller.getSnapshot().draft?.advanced.max_tokens, 2000);
    const confirmed = guard.request({ retainedEditors: [], commit: () => { left++; } });
    assert.equal(await guard.confirmLeave(), true);
    assert.equal(await confirmed, true);
    t.mock.timers.tick(1000);
    assert.equal(left, 1);
    assert.equal(pending.length, 0, "discarding must neither repeat settings.apply nor query settings.operation");
    assert.equal(controller.dirty(), false);
  } finally { unsubscribe(); controller.revoke(); }
});

test("unknown settings writes query the original attempt and acknowledged read failures never resubmit", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { controller, next, pending, snapshot } = await settingsHarness();
  try {
    controller.updateDraft(draft => ({ ...draft, advanced: { ...draft.advanced, max_tokens: 2000 } }));
    t.mock.timers.tick(400);
    const write = await next("settings.apply");
    assert.deepEqual(write.payload.patch, { advanced: { max_tokens: 2000 } });
    write.reject(new Error("response lost"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(controller.getSnapshot().savePhase, "unknown");
    controller.retrySave();
    const unknown = await next("settings.operation");
    assert.deepEqual(unknown.payload, { operation_id: write.payload.operation_id, expected_epoch: "epoch" });
    unknown.ok({ found: false, operation_id: write.payload.operation_id, epoch: "new-process" });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(controller.getSnapshot().savePhase, "unknown");
    assert.equal(pending.some(item => item.method === "settings.apply"), false);
    controller.retrySave();
    const receipt = await next("settings.operation");
    receipt.ok({ found: true, operation_id: write.payload.operation_id, result: { epoch: "epoch", generation: 2, changed: true } });
    const read = await next("settings.read");
    read.reject(new Error("read failed"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(controller.getSnapshot().savePhase, "refresh-error");
    assert.equal(controller.editorSource.getSnapshot()[0].unknown, true);
    assert.equal(controller.editorSource.getSnapshot()[0].pending, false);
    controller.retrySave();
    const retry = await next("settings.read");
    retry.ok({ ...snapshot, generation: 2, advanced: { ...snapshot.advanced, max_tokens: 2000 } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(controller.getSnapshot().savePhase, "idle");
    assert.equal(controller.dirty(), false);
    assert.equal(pending.length, 0);
  } finally { controller.revoke(); }
});

test("successful settings save retires only its submitted secret and fields while later typing remains queued", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const model = createModelRegistration();
  model.model = "model"; model.model_context_window = 10000;
  const savedModel = { id: model.id, provider: model.provider, base_url: model.base_url, model: model.model, effort: model.effort,
    model_context_window: model.model_context_window, model_auto_compact_token_limit: model.model_auto_compact_token_limit, credential: model.credential };
  const snapshot = { ...testSettings(), models: [savedModel] };
  const { controller, next } = await settingsHarness(snapshot);
  try {
    controller.updateDraft(draft => ({ ...draft, models: draft.models.map(item => ({ ...item, credentialEdit: { action: "replace", value: "first-secret" } })) }));
    t.mock.timers.tick(400);
    const first = await next("settings.apply");
    assert.deepEqual(first.payload.patch, { models: { update: [{ id: model.id, patch: { credential: { action: "replace", value: "first-secret" } } }] } });
    controller.updateDraft(draft => ({ ...draft, advanced: { ...draft.advanced, memory_window: 8 },
      models: draft.models.map(item => ({ ...item, credentialEdit: { action: "replace", value: "later-secret" } })) }));
    first.ok({ epoch: "epoch", generation: 2, changed: true });
    const fresh = await next("settings.read");
    fresh.ok({ ...snapshot, generation: 2, models: [{ ...savedModel, credential: { kind: "literal", configured: true, available: true } }] });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(controller.getSnapshot().draft?.models[0].credentialEdit, { action: "replace", value: "later-secret" });
    assert.equal(controller.getSnapshot().draft?.advanced.memory_window, 8);
    t.mock.timers.tick(400);
    const second = await next("settings.apply");
    assert.deepEqual(second.payload.patch, { advanced: { memory_window: 8 }, models: { update: [{ id: model.id, patch: { credential: { action: "replace", value: "later-secret" } } }] } });
    second.ok({ epoch: "epoch", generation: 3, changed: true });
    const final = await next("settings.read");
    final.ok({ ...snapshot, generation: 3, advanced: { ...snapshot.advanced, memory_window: 8 }, models: [{ ...savedModel, credential: { kind: "literal", configured: true, available: true } }] });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(controller.getSnapshot().draft?.models[0].credentialEdit, { action: "keep" });
    assert.equal(controller.dirty(), false);
  } finally { controller.revoke(); }
});

test("concurrent readers share one settings read and cancelled removal plans cannot reopen", async () => {
  const { controller, next, pending, snapshot } = await settingsHarness();
  try {
    const first = controller.load(), second = controller.load();
    assert.equal(pending.filter(item => item.method === "settings.read").length, 1);
    const read = await next("settings.read"); read.ok(snapshot);
    assert.deepEqual(await first, await second);
    const a = crypto.randomUUID(), b = crypto.randomUUID();
    const removeA = controller.requestRemoval(a), callA = await next("models.removalPlan");
    const removeB = controller.requestRemoval(b), callB = await next("models.removalPlan");
    callB.ok({ epoch: "epoch", generation: 1, id: b, references: [] }); await removeB;
    controller.cancelRemoval();
    callA.ok({ epoch: "epoch", generation: 1, id: a, references: [] }); await removeA;
    assert.equal(controller.getSnapshot().pendingRemoval, null);
    assert.equal(controller.getSnapshot().removalLoading, false);
  } finally { controller.revoke(); }
});

test("authorization reset clears model secret drafts and ignores a previous read", async () => {
  const { controller, next, services, snapshot } = await settingsHarness();
  controller.startModel(true);
  const id = controller.getSnapshot().newModel!.id;
  controller.updateModel(id, model => ({ ...model, credentialEdit: { action: "replace", value: "private draft" } }));
  const reading = controller.load(), reply = await next("settings.read");
  services.resources.clear(); controller.revoke();
  reply.ok(snapshot); assert.equal(await reading, null);
  assert.equal(controller.getSnapshot().newModel, null);
  assert.equal(controller.getSnapshot().draft, null);
  assert.equal(controller.getSnapshot().snapshot, null);
});

test("public settings events preserve a pending draft across disconnect and reconcile its original write", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { controller, services, next, pending, snapshot } = await settingsHarness();
  services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  const unsubscribe = controller.subscribeEvents();
  try {
    services.sessions.receive({ method: "runtime.applied", connection_id: "connection", epoch: "epoch", watermark: 1,
      payload: { epoch: "epoch", generation: 2, changed: true } });
    const remote = await next("settings.read");
    remote.ok({ ...snapshot, generation: 2, advanced: { ...snapshot.advanced, dev_mode: false } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(controller.getSnapshot().draft?.advanced.dev_mode, false);
    controller.updateDraft(draft => ({ ...draft, advanced: { ...draft.advanced, memory_window: 9 } }));
    t.mock.timers.tick(400);
    const write = await next("settings.apply");
    assert.deepEqual(write.payload.patch, { advanced: { memory_window: 9 } });
    assert.equal(write.payload.expected_generation, 2);
    services.sessions.disconnect();
    write.reject(new Error("connection lost"));
    await new Promise(resolve => setImmediate(resolve));
    services.sessions.resetConnection({ connectionId: "reconnected", epoch: "epoch" });
    const refresh = await next("settings.read");
    const applied = { ...snapshot, generation: 3, advanced: { ...snapshot.advanced, dev_mode: false, memory_window: 9 } };
    refresh.ok(applied);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(controller.getSnapshot().savePhase, "unknown");
    assert.equal(controller.getSnapshot().draft?.advanced.memory_window, 9);
    assert.equal(controller.getSnapshot().snapshot?.generation, 2);
    assert.equal(pending.some(item => item.method === "settings.apply"), false);
    controller.retrySave();
    const query = await next("settings.operation");
    assert.deepEqual(query.payload, { operation_id: write.payload.operation_id, expected_epoch: "epoch" });
    query.ok({ found: true, operation_id: write.payload.operation_id, result: { epoch: "epoch", generation: 3, changed: true } });
    const confirmed = await next("settings.read");
    confirmed.ok(applied);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(controller.getSnapshot().savePhase, "idle");
    assert.equal(controller.getSnapshot().snapshot?.generation, 3);
    assert.equal(controller.dirty(), false);
  } finally {
    unsubscribe();
    services.sessions.disconnect();
    controller.revoke();
  }
});
