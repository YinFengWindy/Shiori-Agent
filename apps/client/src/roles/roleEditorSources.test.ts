import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoleEditorSource, createRoleCreationSource } from "./roleEditorSources";
import { createRoleEditorStore } from "./roleEditorStore";
import { createRoleCreationStore } from "./roleCreationStore";
import { createClientLeaveGuard } from "../navigation/clientLeaveGuard";
import { deferred, roleHarness, testHost, testRole } from "./roleTestHarness";

test("real role source retains identity through remote updates/save and exposes pending and later typing", async () => {
  const { services, next } = roleHarness(), role = testRole();
  services.sessions.setRoles([role]);
  const owner = createRoleEditorStore(services), source = createRoleEditorSource(owner);
  owner.open(role.id);
  const initial = source.getSnapshot(), identity = initial[0].identity;
  assert.equal(source.getSnapshot(), initial);
  owner.update(form => ({ ...form, name: "submitted" }));
  const saving = owner.save(), call = await next("roles.update");
  assert.equal(source.getSnapshot()[0].pending, true);
  assert.equal(source.getSnapshot()[0].identity, identity);
  owner.update(form => ({ ...form, name: "later" }));
  call.ok({ role: { ...role, name: "submitted" } });
  assert.equal(await saving, true);
  assert.equal(source.getSnapshot()[0].dirty, true);
  await source.getSnapshot()[0].discard();
  assert.equal(source.getSnapshot()[0].dirty, false);
  assert.equal(source.getSnapshot()[0].identity, identity);
  owner.clear();
  owner.open(role.id);
  assert.notEqual(source.getSnapshot()[0].identity, identity);
});

test("creation preparation blocks navigation and unknown create retains its real discard refusal", async () => {
  const { services, next } = roleHarness(), selected = deferred<[]>();
  const owner = createRoleCreationStore(services, testHost({ selectFiles: () => selected.promise }));
  const source = createRoleCreationSource(owner);
  const prepare = owner.previewRoleCard();
  assert.equal(source.getSnapshot()[0].pending, true);
  selected.resolve([]);
  await prepare;
  assert.equal(source.getSnapshot()[0].pending, false);
  owner.updateForm(form => ({ ...form, name: "Joye", profile: { character: { behavior_rules: "rules" } } }));
  const saving = owner.submit(), call = await next("roles.create");
  call.reject(new Error("connection lost after commit"));
  await saving;
  assert.equal(source.getSnapshot()[0].unknown, true);
  let navigated = false;
  const guard = createClientLeaveGuard(() => ({ lifetime: "device", editorSources: [source] }));
  const leaving = guard.request({ retainedEditors: [], commit() { navigated = true; } });
  assert.equal(await guard.confirmLeave(), false);
  assert.match(guard.getSnapshot()!.error, /尚未完成/);
  assert.equal(navigated, false);
  guard.cancelLeave();
  assert.equal(await leaving, false);
});

test("creation discard keeps its clean identity until actual retirement", async () => {
  const cleanup = deferred<void>();
  const owner = createRoleCreationStore(roleHarness().services, testHost());
  const source = createRoleCreationSource(owner);
  owner.updateForm(form => ({ ...form, name: "draft" }));
  const identity = source.getSnapshot()[0].identity;
  await source.getSnapshot()[0].discard();
  assert.equal(source.getSnapshot()[0].identity, identity);
  assert.equal(source.getSnapshot()[0].dirty, false);
  owner.revoke();
  assert.notEqual(source.getSnapshot()[0].identity, identity);
  cleanup.resolve();
});
