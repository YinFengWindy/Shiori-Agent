/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { createClientLeaveGuard, type ClientNavigationContext } from "./clientLeaveGuard";

function setup() {
  const changes: string[] = [];
  let context: ClientNavigationContext = { lifetime: "device:1", editor: { key: "role:joye:edit", lifetime: 1, label: "Joye", dirty: true, discard() { changes.push("discard"); } } };
  const guard = createClientLeaveGuard(() => context);
  return { guard, changes, get context() { return context; }, set context(value) { context = value; }, intent(page: string, nextDraftKey: string | null = null) { return { nextDraftKey, commit() { changes.push(page); } }; } };
}

test("same-editor navigation preserves edits, while cancel leaves every navigation mutation untouched", async () => {
  const view = setup();
  assert.equal(await view.guard.request(view.intent("assets", "role:joye:edit")), true);
  assert.deepEqual(view.changes, ["assets"]);
  const leaving = view.guard.request(view.intent("another-role"));
  assert.equal(view.guard.getSnapshot()?.label, "Joye");
  assert.deepEqual(view.changes, ["assets"]);
  view.guard.cancelLeave();
  assert.equal(await leaving, false);
  assert.equal(await view.guard.confirmLeave(), false);
  assert.deepEqual(view.changes, ["assets"]);
});

test("last pending intent wins and discard runs once before the complete navigation", async () => {
  const view = setup();
  const first = view.guard.request(view.intent("first-role"));
  const second = view.guard.request(view.intent("settings"));
  assert.equal(await first, false);
  const confirming = view.guard.confirmLeave();
  assert.equal(await view.guard.confirmLeave(), false);
  assert.equal(await confirming, true);
  assert.equal(await second, true);
  assert.deepEqual(view.changes, ["discard", "settings"]);
  assert.equal(view.guard.getSnapshot(), null);
});

test("discard failure keeps the intended route pending and permits an explicit successful retry", async () => {
  const view = setup();
  view.context.editor!.discard = () => { throw new Error("磁盘只读"); };
  const leaving = view.guard.request(view.intent("settings"));
  assert.equal(await view.guard.confirmLeave(), false);
  assert.deepEqual(view.guard.getSnapshot(), { label: "Joye", busy: false, error: "磁盘只读" });
  assert.deepEqual(view.changes, []);
  view.context.editor!.discard = () => { view.changes.push("discard"); };
  assert.equal(await view.guard.confirmLeave(), true);
  assert.equal(await leaving, true);
  assert.deepEqual(view.changes, ["discard", "settings"]);
});

test("a new request during async discard stays busy and only the last destination commits after that one discard", async () => {
  const view = setup();
  let finish!: () => void;
  view.context.editor!.discard = () => {
    view.changes.push("discard-start");
    return new Promise<void>(resolve => { finish = () => { view.changes.push("discard-end"); resolve(); }; });
  };
  const first = view.guard.request(view.intent("first"));
  const confirming = view.guard.confirmLeave();
  const second = view.guard.request(view.intent("second"));
  assert.equal(await first, false);
  assert.equal(view.guard.getSnapshot()?.busy, true);
  assert.equal(await view.guard.confirmLeave(), false);
  const last = view.guard.request(view.intent("assets", "role:joye:edit"));
  assert.equal(await second, false);
  assert.deepEqual(view.changes, ["discard-start"]);
  finish();
  assert.equal(await confirming, true);
  assert.equal(await last, true);
  assert.deepEqual(view.changes, ["discard-start", "discard-end", "assets"]);
});

test("authorization or editor replacement invalidates confirmation and an already-running discard cannot navigate", async () => {
  const view = setup();
  const old = view.guard.request(view.intent("old-device-page"));
  view.context = { ...view.context, lifetime: "device:2" };
  assert.equal(await view.guard.confirmLeave(), false);
  assert.equal(await old, false);
  let finish!: () => void;
  view.context.editor!.discard = () => new Promise<void>(resolve => { finish = resolve; });
  const leaving = view.guard.request(view.intent("old-editor-page"));
  const confirming = view.guard.confirmLeave();
  view.context = { ...view.context, editor: { ...view.context.editor!, lifetime: 2 } };
  view.guard.invalidate();
  finish();
  assert.equal(await confirming, false);
  assert.equal(await leaving, false);
  assert.deepEqual(view.changes, []);
});

test("a rejected navigation commit is never reported as successful", async () => {
  const view = setup();
  const failure = new Error("目标不存在");
  const leaving = view.guard.request({ nextDraftKey: null, commit() { throw failure; } });
  const expected = assert.rejects(leaving, failure);
  await assert.rejects(view.guard.confirmLeave(), failure);
  await expected;
  assert.equal(view.guard.getSnapshot(), null);
});
