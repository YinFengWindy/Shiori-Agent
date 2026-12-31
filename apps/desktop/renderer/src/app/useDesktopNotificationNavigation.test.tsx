import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import { createClientApi } from "../../../../client/src/api/clientApi";
import { createMessageNavigator } from "../../../../client/src/chat/messageNavigator";
import { createClientLeaveGuard } from "../../../../client/src/navigation/clientLeaveGuard";
import { roleHarness } from "../../../../client/src/roles/roleTestHarness";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { DesktopNotificationsApi, NotificationChatTarget } from "../../../src/notifications/contract";
import { createFeedbackRecorder } from "../shared/testing/feedbackRecorder";
import { useDesktopNotificationNavigation } from "./useDesktopNotificationNavigation";

function destination(id: number, roleId: string): NotificationChatTarget {
  return { id, roleId, sessionKey: 'role:' + roleId, instanceId: "pc", generation: "generation", messageId: 'message:' + id };
}

async function harness({ ready = true, guarded = false, pending = null as NotificationChatTarget | null } = {}) {
  let target = pending;
  let clickListener: (() => void) | undefined;
  const draft = { identity: { key: "edit", lifetime: 1 }, label: "draft", dirty: guarded,
    pending: false, unknown: false, discard() { this.dirty = false; } };
  const guard = createClientLeaveGuard(() => ({ lifetime: "pc", editorSources: [
    { getSnapshot: () => [draft], subscribe: () => () => {} },
  ] }));
  let openResult: boolean | Promise<boolean> = true;
  const opened: string[] = [];
  const views: unknown[] = [];
  const acknowledged: number[] = [];
  const feedback = createFeedbackRecorder();
  const api: DesktopNotificationsApi = {
    setViewing() {},
    getPending: async () => target,
    acknowledge: async (id) => {
      acknowledged.push(id);
      if (target?.id === id) target = null;
    },
    onClicked: (listener) => {
      clickListener = listener;
      return () => { clickListener = undefined; };
    },
  };
  const { services: { sessions } } = roleHarness();
  await sessions.identify();
  const { request } = createClientApi(async method => {
    const current = target!;
    const row = { message_id: current.messageId, seq: 1, role_name: current.roleId, preview: "saved", kind: "text", avatar: null, image: null };
    const payload = method === "notifications.sync" ? { instance_id: "pc", sessions: [{ role_id: current.roleId,
      session_key: 'role:' + current.roleId, generation: "generation", read_through_seq: -1, head_seq: 1, revision: 1 }] }
      : { items: [], active: [row], scanned_through: 1, read_through_seq: -1 };
    return { id: "one", type: "response", method, payload, error: null };
  });
  const navigator = createMessageNavigator({ sessions, async navigate(roleId, current, onCancelLeave) {
    const allowed = await guard.request({ retainedEditors: [], onCancelLeave, commit() {} });
    if (!allowed || !current()) return false;
    views.push({ recordHistory: false });
    opened.push(roleId);
    if (!await openResult || !current()) return false;
    sessions.updateSession(roleId, () => ({ key: 'role:' + roleId, created_at: "", updated_at: "", last_consolidated: 0,
      metadata: {}, messages: [{ id: target!.messageId, role: "assistant", content: "saved" }] }));
    return true;
  } });
  function Harness() {
    useDesktopNotificationNavigation({ ready, request, navigator, feedback: feedback.reporter });
    return null;
  }
  const view = await mountTestComponent(null);
  Object.defineProperty(window, "miraDesktop", { configurable: true, value: { notifications: api } });
  await view.render(<Harness />);
  return {
    view, api, opened, views, acknowledged, feedback, navigator, guard, draft,
    pending: () => target,
    subscribed: () => Boolean(clickListener),
    openResult: (result: boolean | Promise<boolean>) => { openResult = result; },
    setReady: async (next: boolean) => { ready = next; await view.render(<Harness />); },
    click: async (next: NotificationChatTarget) => {
      target = next;
      await act(async () => clickListener?.());
    },
    confirm: async () => { await act(async () => { await guard.confirmLeave(); }); },
  };
}

test("a startup click waits for the initial role load, switches to chat and acknowledges only after open", async () => {
  const h = await harness({ ready: false, pending: destination(1, "other") });
  try {
    assert.deepEqual(h.opened, []);
    assert.equal(h.subscribed(), false);
    await h.setReady(true);
    assert.deepEqual(h.views, [{ recordHistory: false }]);
    assert.deepEqual(h.opened, ["other"]);
    assert.deepEqual(h.acknowledged, [1]);
    assert.equal(h.navigator.getSnapshot().pendingMessageKey, "message:1");
    assert.equal(h.pending(), null);
  } finally { await h.view.cleanup(); }
});

test("unsaved edits defer both role and view changes; the latest clicked role wins", async () => {
  const h = await harness({ guarded: true });
  try {
    await h.click(destination(1, "first"));
    await h.click(destination(2, "second"));
    assert.deepEqual(h.opened, []);
    assert.deepEqual(h.views, []);
    assert.deepEqual(h.acknowledged, []);
    await h.confirm();
    assert.deepEqual(h.opened, ["second"]);
    assert.deepEqual(h.acknowledged, [2]);
  } finally { await h.view.cleanup(); }
});

test("cancelling the draft prompt consumes only the latest click, even after saving and unlocking", async () => {
  const h = await harness({ guarded: true });
  try {
    await h.click(destination(8, "mira"));
    await h.click(destination(9, "mira"));
    assert.ok(h.guard.getSnapshot());
    assert.deepEqual(h.acknowledged, []);
    await act(async () => h.guard.cancelLeave());
    assert.equal(h.draft.dirty, true);
    await h.setReady(false);
    h.draft.dirty = false;
    await h.setReady(true);
    assert.deepEqual(h.opened, []);
    assert.deepEqual(h.acknowledged, [9]);
    assert.equal(h.pending(), null);
  } finally { await h.view.cleanup(); }
});

test("a retired editor invalidates the prompt without consuming the pending click", async () => {
  const h = await harness({ guarded: true, pending: destination(10, "mira") });
  try {
    assert.ok(h.guard.getSnapshot());
    h.draft.identity = { key: "edit", lifetime: 2 };
    await act(async () => h.guard.invalidate());
    assert.equal(h.guard.getSnapshot(), null);
    assert.deepEqual(h.acknowledged, []);
    await h.setReady(false);
    h.draft.dirty = false;
    await h.setReady(true);
    assert.deepEqual(h.opened, ["mira"]);
    assert.deepEqual(h.acknowledged, [10]);
  } finally { await h.view.cleanup(); }
});

test("a failed chat open retains the target and retries after bridge recovery", async () => {
  const h = await harness();
  try {
    h.openResult(false);
    await h.click(destination(3, "mira"));
    assert.deepEqual(h.acknowledged, []);
    assert.equal(h.pending()?.roleId, "mira");
    await h.setReady(false);
    h.openResult(true);
    await h.setReady(true);
    assert.deepEqual(h.opened, ["mira", "mira"]);
    assert.deepEqual(h.acknowledged, [3]);
  } finally { await h.view.cleanup(); }
});

test("renderer teardown while opening leaves the target pending for the next renderer", async () => {
  const h = await harness();
  let finish!: (opened: boolean) => void;
  h.openResult(new Promise<boolean>((resolve) => { finish = resolve; }));
  await h.click(destination(4, "mira"));
  await h.view.cleanup();
  finish(true);
  await Promise.resolve();
  assert.equal(h.subscribed(), false);
  assert.deepEqual(h.acknowledged, []);
  assert.equal(h.pending()?.id, 4);
  const reloaded = await harness({ pending: h.pending() });
  try {
    assert.deepEqual(reloaded.opened, ["mira"]);
    assert.deepEqual(reloaded.acknowledged, [4]);
  } finally { await reloaded.view.cleanup(); }
});

test("IPC failures report feedback and a duplicate click signal cannot open the same target twice", async () => {
  const h = await harness();
  try {
    await h.click(destination(5, "mira"));
    await h.click(destination(5, "mira"));
    assert.deepEqual(h.opened, ["mira"]);
    h.api.getPending = async () => { throw new Error("IPC unavailable"); };
    await h.click(destination(6, "other"));
    assert.deepEqual(h.feedback.messages("error"), ["打开通知会话失败：IPC unavailable"]);
  } finally { await h.view.cleanup(); }
});

test("an old generation cannot redirect a toast to a newly created chat with the same role ID", async () => {
  const h = await harness();
  try {
    await h.click({ ...destination(7, "mira"), generation: "deleted" });
    assert.deepEqual(h.opened, []);
    assert.deepEqual(h.acknowledged, []);
    assert.equal(h.feedback.messages("error").length, 1);
  } finally { await h.view.cleanup(); }
});
