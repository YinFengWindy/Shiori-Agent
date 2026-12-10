import assert from "node:assert/strict";
import { test } from "node:test";
import { autosaveDebounceMs } from "@yinfengwindy/shiori-sdk/host-internal";
import type { ClientPluginConfigSnapshot } from "../api/responses.generated";
import { createClientLeaveGuard } from "../navigation/clientLeaveGuard";
import { pluginEntry, pluginHarness } from "./pluginTestHarness";
import { createPluginConfigController } from "./pluginConfigController";
import { configPathKey } from "./pluginConfigDraft";

const snapshot = (): ClientPluginConfigSnapshot => ({ epoch: "epoch", generation: 1, candidate_ref: "candidate-a", plugin_id: "plugin",
  schema_revision: "schema-1", config_revision: "config-1", status: "editable", reason: "",
  schema: { type: "object", properties: {
    endpoint: { type: "object", properties: { timeout: { type: "integer" }, api_key: { type: "string", writeOnly: true } } },
    accounts: { type: "array", items: { type: "object", properties: { name: { type: "string" }, token: { type: "string", writeOnly: true } } } },
    session_tokens: { type: "array", writeOnly: true },
  } },
  values: { endpoint: { timeout: 10 }, accounts: [{ name: "first" }, { name: "second" }] },
  protected_fields: [
    { path: ["endpoint", "api_key"], kind: "reference", configured: true, available: true, opaque: false },
    { path: ["accounts", 0, "token"], kind: "literal", configured: true, available: true, opaque: false },
    { path: ["accounts", 1, "token"], kind: "literal", configured: true, available: true, opaque: false },
    { path: ["session_tokens"], kind: "literal", configured: true, available: null, opaque: true },
  ],
  atomic_fields: [ { path: ["accounts"], field_revision: "array-1", contains_protected: true },
    { path: ["session_tokens"], field_revision: "opaque-array-1", contains_protected: true } ],
});
async function setup() {
  const harness = await pluginHarness(), owner = createPluginConfigController(harness.services, harness.catalog);
  const opening = owner.prepareCandidate(pluginEntry());
  (await harness.next("plugin.config.read")).ok(snapshot());
  const target = await opening; assert.ok(target);
  owner.openTarget(target);
  return { ...harness, owner, target, identity: owner.editorFor(target)!.identity };
}

test("invalid JSON remains protected across route changes without a request or parser input echo", async () => {
  const { owner, catalog, target, identity, pending } = await setup();
  try {
    owner.updateText(identity, ["endpoint"], '{"SYNTHETIC_PRIVATE', "json");
    assert.equal(await owner.save(target), false);
    assert.equal(owner.editorFor(target)?.error, "JSON 格式无效");
    assert.throws(() => owner.closeTarget(target), /确认离开/);
    const guard = createClientLeaveGuard(() => ({ lifetime: "scope", editorSources: [owner.editorSource] }));
    const leaving = guard.request({ retainedEditors: [], commit() { owner.closeTarget(target); } });
    assert.equal(await guard.confirmLeave(), true); assert.equal(await leaving, true);
    assert.equal(owner.editorFor(target), undefined);
    assert.equal(pending.some(call => call.method === "plugin.config.patch"), false);
  } finally { owner.dispose(); catalog.dispose(); }
});

test("object JSON emits leaf changes and arrays keep original CAS with explicit protected decisions", async () => {
  const { owner, catalog, target, identity, next } = await setup();
  try {
    owner.updateText(identity, ["endpoint"], '{"timeout":20}', "json");
    owner.updateText(identity, ["accounts"], '[{"name":"second"},{"name":"first"}]', "json");
    owner.editProtected(identity, ["accounts", 0, "token"], "replace", "SYNTHETIC_NEW");
    owner.editProtected(identity, ["accounts", 1, "token"], "clear");
    owner.editProtected(identity, ["session_tokens"], "clear");
    const saving = owner.save(target), write = await next("plugin.config.patch");
    assert.deepEqual(write.payload.changes, [
      { kind: "set", path: ["endpoint", "timeout"], value: 20, protected_decisions: [] },
      { kind: "set", path: ["accounts"], value: [{ name: "second" }, { name: "first" }], expected_field_revision: "array-1", protected_decisions: [
        { relative_path: [0, "token"], edit: { action: "replace", value: "SYNTHETIC_NEW" } },
        { relative_path: [1, "token"], edit: { action: "clear" } },
      ] },
      { kind: "protected", path: ["session_tokens"], edit: { action: "clear" }, expected_field_revision: "opaque-array-1" },
    ]);
    write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", generation: 2, changed: true });
    (await next("plugin.config.read")).ok({ ...snapshot(), config_revision: "config-2", values: { endpoint: { timeout: 20 }, accounts: [{ name: "second" }, { name: "first" }] } });
    assert.equal(await saving, true);
    assert.equal(owner.editorSource.getSnapshot()[0].dirty, false);
    assert.equal(JSON.stringify(owner.getSnapshot()).includes("SYNTHETIC_NEW"), false);
  } finally { owner.dispose(); catalog.dispose(); }
});

test("accepted config save survives a stream gap, retires submitted secrets and preserves later invalid text", async () => {
  const { owner, catalog, services, target, identity, next, pending } = await setup();
  try {
    owner.editProtected(identity, ["endpoint", "api_key"], "replace", "SYNTHETIC_SENT");
    owner.updateText(identity, ["endpoint"], '{"timeout":20}', "json");
    const saving = owner.save(target), write = await next("plugin.config.patch");
    services.sessions.receive({ method: "plugin.config.updated", connection_id: "connection", epoch: "epoch", watermark: 2,
      payload: { epoch: "epoch", candidate_ref: "candidate-a", schema_revision: "schema-1", config_revision: "config-1" } });
    assert.equal(owner.editorFor(target)?.pending, true);
    owner.updateText(identity, ["endpoint"], "{", "json");
    owner.editProtected(identity, ["endpoint", "api_key"], "replace", "SYNTHETIC_LATER");
    while (pending.some(call => call.method === "plugin.config.read")) (await next("plugin.config.read")).ok(snapshot());
    while (pending.some(call => call.method === "plugins.catalog")) (await next("plugins.catalog")).reject(new Error("unrelated read"));
    write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", generation: 2, changed: true });
    (await next("plugin.config.read")).reject(new Error("read failed"));
    assert.equal(await saving, true);
    const editor = owner.editorFor(target)!;
    assert.equal(editor.notice, "已保存"); assert.equal(editor.needsReadback, true);
    assert.equal(editor.draft.ordinary[configPathKey(["endpoint"])].text, "{");
    assert.equal(editor.draft.protected[configPathKey(["endpoint", "api_key"])].text, "SYNTHETIC_LATER");
    assert.equal(JSON.stringify(owner.getSnapshot()).includes("SYNTHETIC_SENT"), false);
    assert.equal(await owner.save(target), false);
  } finally { owner.dispose(); catalog.dispose(); }
});

test("history refuses changed schemas, clears protected input and keeps unknown writes after discard/reopen", async () => {
  const { owner, catalog, target, identity, next, pending } = await setup();
  try {
    owner.editProtected(identity, ["endpoint", "api_key"], "replace", "SYNTHETIC_PRIVATE");
    const saving = owner.save(target), write = await next("plugin.config.patch");
    write.reject(new Error("reply lost")); await saving;
    owner.editorSource.getSnapshot()[0].discard(); owner.closeTarget(target); owner.openTarget(target);
    (await next("plugin.config.read")).ok(snapshot()); await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(owner.editorFor(target)?.unknown, true);
    assert.equal(await owner.save(target), false);
    const recovering = owner.recover(target), lookup = await next("plugin.config.operation");
    assert.equal(lookup.payload.operation_id, write.payload.operation_id);
    lookup.ok({ found: false, operation_id: write.payload.operation_id, epoch: "epoch" }); await recovering;
    owner.editProtected(owner.editorFor(target)!.identity, ["endpoint", "api_key"], "replace", "SYNTHETIC_NEW_DRAFT");
    const refreshing = owner.refresh(target);
    (await next("plugin.config.read")).ok({ ...snapshot(), schema_revision: "schema-2" }); await refreshing;
    assert.equal(owner.editorFor(target)?.stale, true);
    assert.equal(owner.editorFor(target)?.target.schemaRevision, "schema-1");
    assert.equal(JSON.stringify(owner.getSnapshot()).includes("SYNTHETIC_"), false);
    assert.equal(pending.some(call => call.method === "plugin.config.patch"), false);
  } finally { owner.dispose(); catalog.dispose(); }
});

test("object drafts preserve a sibling added by another writer during read reconciliation", async () => {
  const { owner, catalog, target, identity, next } = await setup();
  try {
    owner.updateText(identity, ["endpoint"], '{"timeout":20}', "json");
    const refreshing = owner.refresh(target);
    const updated = { ...snapshot(), config_revision: "remote-2", values: { ...snapshot().values, endpoint: { timeout: 10, retry: 3 } } };
    (await next("plugin.config.read")).ok(updated); await refreshing;
    const saving = owner.save(target), write = await next("plugin.config.patch");
    assert.deepEqual(write.payload.changes, [{ kind: "set", path: ["endpoint", "timeout"], value: 20, protected_decisions: [] }]);
    owner.updateText(identity, ["endpoint"], '{"timeout":20,"backoff":5}', "json");
    write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", generation: 2, changed: true });
    (await next("plugin.config.read")).ok({ ...updated, values: { ...updated.values, endpoint: { timeout: 20, retry: 3 } } });
    assert.equal(await saving, true);
    assert.deepEqual(owner.editorFor(target)?.snapshot?.values.endpoint, { timeout: 20, retry: 3 });
    const remoteRead = owner.refresh(target);
    const remote = { ...updated, config_revision: "remote-3", values: { ...updated.values, endpoint: { timeout: 30, retry: 3 } } };
    (await next("plugin.config.read")).ok(remote); await remoteRead;
    const laterSave = owner.save(target), laterWrite = await next("plugin.config.patch");
    assert.deepEqual(laterWrite.payload.changes, [{ kind: "set", path: ["endpoint", "backoff"], value: 5, protected_decisions: [] }]);
    laterWrite.ok({ operation_id: laterWrite.payload.operation_id, epoch: "epoch", generation: 3, changed: true });
    (await next("plugin.config.read")).ok({ ...remote, values: { ...remote.values, endpoint: { timeout: 30, retry: 3, backoff: 5 } } });
    assert.equal(await laterSave, true);
  } finally { owner.dispose(); catalog.dispose(); }
});

test("autosave coalesces edits and submits a later array edit only after reading back the first write", async () => {
  const { owner, catalog, target, identity, next, pending } = await setup();
  const delay = () => new Promise(resolve => setTimeout(resolve, autosaveDebounceMs + 25));
  const field = (revision: string) => ({ path: ["names"], field_revision: revision, contains_protected: false });
  const names = (value: string, revision: string) => ({ ...snapshot(), values: { names: [value] }, atomic_fields: [field(revision)] });
  try {
    const reading = owner.refresh(target);
    (await next("plugin.config.read")).ok(names("old", "r1")); await reading;
    owner.updateValue(identity, ["names"], ["in progress"]);
    owner.updateValue(identity, ["names"], ["first"]);
    await delay();
    const first = await next("plugin.config.patch");
    assert.deepEqual(first.payload.changes, [{ kind: "set", path: ["names"], value: ["first"], expected_field_revision: "r1", protected_decisions: [] }]);
    owner.updateValue(identity, ["names"], ["later"]);
    await delay(); assert.equal(pending.length, 0);
    first.ok({ operation_id: first.payload.operation_id, epoch: "epoch", generation: 2, changed: true });
    (await next("plugin.config.read")).ok(names("first", "r2"));
    await delay();
    const later = await next("plugin.config.patch");
    assert.deepEqual(later.payload.changes, [{ kind: "set", path: ["names"], value: ["later"], expected_field_revision: "r2", protected_decisions: [] }]);
    later.ok({ operation_id: later.payload.operation_id, epoch: "epoch", generation: 3, changed: true });
    (await next("plugin.config.read")).ok(names("later", "r3"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(owner.editorSource.getSnapshot()[0].dirty, false);
  } finally { owner.dispose(); catalog.dispose(); }
});
