/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { createClientLeaveGuard, type ActiveClientEditor, type ClientEditorIdentity, type ClientNavigationContext } from "./clientLeaveGuard";

function setup() {
  const changes: string[] = [];
  let items: readonly ActiveClientEditor[] = [];
  const listeners = new Set<() => void>();
  const source = { getSnapshot: () => items, subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; } };
  let context: ClientNavigationContext = { lifetime: "device:1", editorSources: [source] };
  function update(identity: ClientEditorIdentity, patch: Partial<ActiveClientEditor>) { items = items.map(item => item.identity === identity ? { ...item, ...patch } : item); listeners.forEach(fn => fn()); }
  function add(label: string, dirty = true) {
    const identity = { key: label, lifetime: 1 };
    items = [...items, { identity, label, dirty, pending: false, unknown: false, discard() { changes.push("discard:" + label); update(identity, { dirty: false, unknown: false }); } }];
    return identity;
  }
  const role = add("Joye");
  const guard = createClientLeaveGuard(() => context);
  return { guard, changes, role, source, add, update, remove(identity: ClientEditorIdentity) { items = items.filter(item => item.identity !== identity); }, get context() { return context; }, set context(value) { context = value; }, intent(page: string, retainedEditors: readonly ClientEditorIdentity[] = []) { return { retainedEditors, commit() { changes.push(page); } }; } };
}

test("only actual retained identities preserve edits; cancellation leaves every mutation untouched", async () => {
  const view = setup();
  assert.equal(await view.guard.request(view.intent("assets", [view.role])), true);
  const leaving = view.guard.request(view.intent("forged", [{ ...view.role }]));
  assert.deepEqual(view.guard.getSnapshot()?.labels, ["Joye"]);
  view.guard.cancelLeave();
  assert.equal(await leaving, false);
  assert.deepEqual(view.changes, ["assets"]);
});

test("whole-conversation exit protects hidden note and both members; internal transitions retain them", async () => {
  const view = setup(), note = view.add("note"), a = view.add("member A"), b = view.add("member B");
  assert.equal(await view.guard.request(view.intent("member B", [view.role, note, a, b])), true);
  const leaving = view.guard.request(view.intent("list", [view.role]));
  assert.deepEqual(view.guard.getSnapshot()?.labels, ["note", "member A", "member B"]);
  assert.equal(await view.guard.confirmLeave(), true);
  assert.equal(await leaving, true);
  assert.deepEqual(view.changes, ["member B", "discard:note", "discard:member A", "discard:member B", "list"]);
});

test("last intent wins and an in-flight discard is awaited once even when the latest destination retains it", async () => {
  const view = setup();
  let finish!: () => void;
  view.update(view.role, { discard() { view.changes.push("start"); return new Promise<void>(resolve => { finish = () => { view.update(view.role, { dirty: false }); view.changes.push("end"); resolve(); }; }); } });
  const first = view.guard.request(view.intent("first"));
  const confirming = view.guard.confirmLeave();
  const second = view.guard.request(view.intent("second"));
  assert.equal(await first, false);
  const last = view.guard.request(view.intent("assets", [view.role]));
  assert.equal(await second, false);
  assert.equal(view.guard.getSnapshot()?.busy, true);
  assert.equal(await view.guard.confirmLeave(), false);
  finish();
  assert.equal(await confirming, true);
  assert.equal(await last, true);
  assert.deepEqual(view.changes, ["start", "end", "assets"]);
});

test("a newer destination cannot reuse confirmation for newly leaving or newly dirty owners", async () => {
  const view = setup(), account = view.add("account"), hidden = view.add("hidden", false);
  let finish!: () => void;
  view.update(view.role, { discard() { return new Promise<void>(resolve => { finish = () => { view.update(view.role, { dirty: false }); resolve(); }; }); } });
  const first = view.guard.request(view.intent("first", [account]));
  const confirming = view.guard.confirmLeave();
  view.update(hidden, { dirty: true });
  const last = view.guard.request(view.intent("settings"));
  assert.equal(await first, false);
  finish();
  assert.equal(await confirming, false);
  assert.deepEqual(view.guard.getSnapshot()?.labels, ["account", "hidden"]);
  assert.deepEqual(view.changes, []);
  assert.equal(await view.guard.confirmLeave(), true);
  assert.equal(await last, true);
  assert.deepEqual(view.changes, ["discard:account", "discard:hidden", "settings"]);
});

test("pending writes reject discard; unknown owners retain their real refusal and explicit retry", async () => {
  const view = setup();
  view.update(view.role, { dirty: false, pending: true });
  assert.equal(view.guard.hasUnsavedChanges(), true);
  const leaving = view.guard.request(view.intent("settings"));
  assert.equal(await view.guard.confirmLeave(), false);
  assert.deepEqual(view.changes, []);
  view.update(view.role, { pending: false, unknown: true, discard() { throw new Error("remote outcome unknown"); } });
  assert.equal(await view.guard.confirmLeave(), false);
  assert.match(view.guard.getSnapshot()!.error, /unknown/);
  view.update(view.role, { unknown: false, discard() {} });
  assert.equal(await view.guard.confirmLeave(), true);
  assert.equal(await leaving, true);
});

test("source removal, same-valued replacement and authorization revocation cannot make an async discard succeed", async () => {
  for (const invalidation of ["remove", "replace", "auth"]) {
    const view = setup();
    let finish!: () => void;
    view.update(view.role, { discard: () => new Promise<void>(resolve => { finish = resolve; }) });
    const leaving = view.guard.request(view.intent("old"));
    const confirming = view.guard.confirmLeave();
    if (invalidation === "remove") view.remove(view.role);
    if (invalidation === "replace") view.update(view.role, { identity: { ...view.role } });
    if (invalidation === "auth") view.context = { ...view.context, lifetime: "device:2" };
    view.guard.invalidate();
    finish();
    assert.equal(await confirming, false);
    assert.equal(await leaving, false);
    assert.deepEqual(view.changes, []);
  }
});

test("a rejected commit is never reported as successful", async () => {
  const view = setup(), failure = new Error("目标不存在");
  const leaving = view.guard.request({ retainedEditors: [], commit() { throw failure; } });
  const expected = assert.rejects(leaving, failure);
  await assert.rejects(view.guard.confirmLeave(), failure);
  await expected;
  assert.equal(view.guard.getSnapshot(), null);
});
