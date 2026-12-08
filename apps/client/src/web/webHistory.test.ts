import assert from "node:assert/strict";
import { test } from "node:test";
import { createClientLeaveGuard, type ActiveClientEditor } from "../navigation/clientLeaveGuard";
import { createClientOverlayStack } from "../navigation/clientOverlayStack";
import { createWebHistory, webRoleListView, type WebViewState } from "./webHistory";

function harness(initial: WebViewState = webRoleListView()) {
  let position = 0, view: WebViewState = initial, editor: ActiveClientEditor | null = null;
  let lifetime = "instance:device:one", commits = 0;
  const entries: unknown[] = [null], pending: unknown[] = [], traversals: number[] = [];
  const overlays = createClientOverlayStack();
  const guard = createClientLeaveGuard(() => ({ lifetime, editorSources: [{ getSnapshot: () => editor ? [editor] : [], subscribe: () => () => {} }] }));
  const history: Pick<History, "state" | "pushState" | "replaceState" | "go" | "back"> = {
    get state() { return entries[position]; },
    pushState(data) { entries.splice(position + 1); entries.push(data); position++; },
    replaceState(data) { entries[position] = data; },
    go(delta = 0) {
      const next = position + delta;
      if (next < 0 || next >= entries.length) return;
      position = next; traversals.push(delta); pending.push(entries[position]);
    },
    back() { this.go(-1); },
  };
  const navigation = { request: guard.request, overlays,
    async requestBack(intent: Parameters<typeof guard.request>[0] | null): Promise<"handled" | "root"> {
      if (overlays.dismissTop() !== "empty") return "handled";
      if (!intent) return "root";
      await guard.request(intent); return "handled";
    } };
  const owner = createWebHistory({ lifetime, isCurrent: () => lifetime === "instance:device:one", history, url: () => "https://shiori.example/", navigation: () => navigation,
    view: () => view, retainedEditors: next => editor && (next.kind === "role-detail" || next.kind === "role-assets") && editor.identity.key === `role:${next.roleId}:edit` ? [editor.identity] : [],
    commit: next => { view = next; commits++; }, report: error => { throw error; } });
  async function pump() {
    for (let limit = 0; limit < 20; limit++) {
      if (pending.length) owner.pop(pending.shift());
      await Promise.resolve(); await Promise.resolve();
      if (!pending.length) return;
    }
    throw new Error("history traversal loop");
  }
  return { owner, history, overlays, guard, pump, traversals,
    get position() { return position; }, get view() { return view; }, get commits() { return commits; },
    setEditor(value: { key: string; lifetime: number; label: string; dirty: boolean; discard(): void }) {
      const identity = { key: value.key, lifetime: value.lifetime };
      editor = { identity, label: value.label, dirty: value.dirty, pending: false, unknown: false,
        discard() { value.discard(); if (editor?.identity === identity) editor = { ...editor, dirty: false }; } };
    },
    advanceAuthorization() { lifetime = "instance:device:two"; },
    changeAuthorization() { lifetime = "instance:device:two"; guard.invalidate(); owner.dispose(); },
  };
}

test("pop restores browser position before confirmation; cancel preserves page and confirm replays once", async () => {
  const h = harness(); await h.owner.openRole("joye");
  let discarded = 0;
  h.setEditor({ key: "role:joye:edit", lifetime: 1, label: "Joye", dirty: true, discard() { discarded++; } });
  h.history.back(); await h.pump();
  assert.equal(h.position, 1); assert.equal(h.view.roleId, "joye"); assert.ok(h.guard.getSnapshot());
  h.guard.cancelLeave(); await h.pump();
  assert.equal(h.position, 1); assert.equal(h.commits, 1); assert.equal(discarded, 0);
  h.history.back(); await h.pump(); await h.guard.confirmLeave(); await h.pump();
  assert.equal(h.position, 0); assert.equal(h.view.roleId, ""); assert.equal(h.commits, 2); assert.equal(discarded, 1);
  assert.deepEqual(h.traversals, [-1, 1, -1, 1, -1]); h.owner.dispose();
});

test("nested overlay Back consumes only the top overlay; blocked overlay stays without leaving its route", async () => {
  const h = harness(); await h.owner.openRole("joye"); h.owner.openImage("image:1");
  const image = h.overlays.register({ dismiss() { h.owner.closeImage(); image.unregister(); } });
  let canDismiss = false;
  const menu = h.overlays.register({ canDismiss: () => canDismiss, dismiss() { menu.unregister(); } });
  assert.equal(h.position, 3);
  h.history.go(-2); await h.pump();
  assert.equal(h.position, 3); assert.equal(h.overlays.getSnapshot().length, 2);
  canDismiss = true; h.history.go(-2); await h.pump();
  assert.equal(h.position, 2); assert.equal(h.overlays.getSnapshot().length, 1); assert.equal(h.view.imageKey, "image:1");
  h.history.back(); await h.pump();
  assert.equal(h.position, 1); assert.equal(h.view.roleId, "joye"); assert.equal(h.view.imageKey, "");
  assert.equal(h.overlays.getSnapshot().length, 0); h.owner.dispose();
});

test("leaf close traverses once; selecting another image replaces its entry and Forward rebinds the overlay", async () => {
  const h = harness(); await h.owner.openRole("joye"); h.owner.openImage("image:1");
  const first = h.overlays.register({ dismiss() { h.owner.closeImage(); first.unregister(); } });
  h.owner.openImage("image:2"); assert.equal(h.position, 2);
  h.owner.closeImage(); first.unregister(); await h.pump();
  assert.equal(h.position, 1); assert.equal(h.view.imageKey, ""); assert.deepEqual(h.traversals, [-1]);
  h.history.go(1); await h.pump();
  assert.equal(h.position, 2); assert.equal(h.view.imageKey, "image:2");
  const restored = h.overlays.register({ dismiss() { h.owner.closeImage(); restored.unregister(); } });
  assert.equal(h.position, 2);
  restored.unregister(); await h.pump(); h.owner.dispose();
});

test("authorization invalidates a waiting pop and disposing never replays its saved intent", async () => {
  const h = harness(); await h.owner.openRole("joye");
  h.setEditor({ key: "role:joye", lifetime: 1, label: "Joye", dirty: true, discard() { throw new Error("old owner"); } });
  h.history.back(); await h.pump(); const traversals = [...h.traversals];
  h.changeAuthorization(); assert.equal(await h.guard.confirmLeave(), false); await h.pump();
  assert.deepEqual(h.traversals, traversals); assert.equal(h.view.roleId, "joye");
  assert.equal(h.guard.getSnapshot(), null);
});


test("jumping into a previous authorization clears route and history together; root exit is not trapped", async () => {
  const h = harness(); await h.owner.openRole("joye");
  h.owner.pop({ owner: "shiori-client", lifetime: "expired", index: 2, roleId: "secret-old-role", imageKey: "", overlayToken: "" });
  assert.deepEqual(h.view, webRoleListView());
  assert.deepEqual(h.history.state, { owner: "shiori-client", lifetime: "instance:device:one", index: 0, ...webRoleListView(), overlayToken: "" });
  const commits = h.commits;
  h.owner.pop(null);
  assert.equal(h.commits, commits); assert.deepEqual(h.traversals, []); h.owner.dispose();
});


test("Back while leave confirmation is visible cancels that overlay without another page traversal", async () => {
  const h = harness(); await h.owner.openRole("joye");
  h.setEditor({ key: "role:joye", lifetime: 1, label: "Joye", dirty: true, discard() {} });
  h.history.back(); await h.pump();
  const confirm = h.overlays.register({ dismiss() { h.guard.cancelLeave(); confirm.unregister(); } });
  h.history.back(); await h.pump();
  assert.equal(h.position, 1); assert.equal(h.view.roleId, "joye");
  assert.equal(h.guard.getSnapshot(), null); assert.equal(h.overlays.getSnapshot().length, 0);
  assert.deepEqual(h.traversals, [-1, 1, -1, 1]); h.owner.dispose();
});

test("resetting obsolete history does not register still-unmounting overlays as new entries", async () => {
  const h = harness(); await h.owner.openRole("joye"); h.owner.openImage("image");
  const image = h.overlays.register({ dismiss() {} });
  const menu = h.overlays.register({ dismiss() {} });
  h.owner.pop({ owner: "shiori-client", lifetime: "expired", index: 0, roleId: "old", imageKey: "", overlayToken: "" });
  menu.unregister(); image.unregister(); await h.pump();
  assert.deepEqual(h.view, webRoleListView());
  assert.equal(h.overlays.getSnapshot().length, 0); assert.deepEqual(h.traversals, []); h.owner.dispose();
});


test("old overlay cleanup cannot navigate after authorization changes but before effect disposal", async () => {
  const h = harness(); await h.owner.openRole("joye"); h.owner.openImage("image");
  const overlay = h.overlays.register({ dismiss() {} });
  h.advanceAuthorization(); overlay.unregister(); await h.pump();
  assert.deepEqual(h.traversals, []); assert.equal(h.position, 2); h.owner.dispose();
});

test("detail and assets share the dirty editor across browser history, while another role waits for the complete leave intent", async () => {
  const h = harness();
  await h.owner.openView({ kind: "role-detail", roleId: "joye", imageKey: "", draftId: "" });
  let discarded = 0;
  h.setEditor({ key: "role:joye:edit", lifetime: 1, label: "Joye", dirty: true, discard() { discarded++; } });
  await h.owner.openView({ kind: "role-assets", roleId: "joye", imageKey: "", draftId: "" });
  assert.equal(h.guard.getSnapshot(), null); assert.equal(discarded, 0);
  h.history.back(); await h.pump();
  assert.equal(h.view.kind, "role-detail"); assert.equal(h.guard.getSnapshot(), null); assert.equal(discarded, 0);
  const other = h.owner.openView({ kind: "role-detail", roleId: "other", imageKey: "", draftId: "" });
  assert.equal(h.view.roleId, "joye"); assert.ok(h.guard.getSnapshot());
  h.guard.cancelLeave(); assert.equal(await other, false);
  assert.equal(h.view.roleId, "joye"); assert.equal(discarded, 0);
  const confirmed = h.owner.openView({ kind: "role-detail", roleId: "other", imageKey: "", draftId: "" });
  await h.guard.confirmLeave(); assert.equal(await confirmed, true);
  assert.equal(h.view.roleId, "other"); assert.equal(discarded, 1); h.owner.dispose();
});

test("chat tools restore through history and phone internal Back does not prematurely close its overlay", async () => {
  const h = harness(); await h.owner.openRole("joye");
  h.owner.openTool("search");
  const search = h.overlays.register({ dismiss() { h.owner.closeTool(); search.unregister(); } });
  assert.equal(h.position, 2); assert.equal(h.view.tool, "search");
  h.history.back(); await h.pump();
  assert.equal(h.position, 1); assert.equal(h.view.tool, undefined); assert.equal(h.view.roleId, "joye");
  h.history.go(1); await h.pump();
  assert.equal(h.view.tool, "search");
  const restored = h.overlays.register({ dismiss() { h.owner.closeTool(); restored.unregister(); } });
  assert.equal(h.position, 2, "restoring an overlay must not create another entry");
  h.owner.closeTool(); restored.unregister(); await h.pump();
  h.owner.openTool("status");
  const status = h.overlays.register({ dismiss() { h.owner.closeTool(); status.unregister(); } });
  h.history.back(); await h.pump();
  assert.equal(h.view.roleId, "joye"); assert.equal(h.view.tool, undefined);
  h.owner.openTool("tasks");
  const tasks = h.overlays.register({ dismiss() { h.owner.closeTool(); tasks.unregister(); } });
  h.history.back(); await h.pump();
  assert.equal(h.view.tool, undefined);
  h.history.go(1); await h.pump();
  assert.equal(h.view.tool, "tasks");
  assert.equal(h.view.roleId, "joye");
  const restoredTasks = h.overlays.register({ dismiss() { h.owner.closeTool(); restoredTasks.unregister(); } });
  h.owner.closeTool(); restoredTasks.unregister(); await h.pump();
  h.owner.openTool("phone");
  let internal = true;
  const phone = h.overlays.register({ dismiss() {
    if (internal) internal = false;
    else { h.owner.closeTool(); phone.unregister(); }
  } });
  h.history.back(); await h.pump();
  assert.equal(internal, false); assert.equal(h.view.tool, "phone"); assert.equal(h.position, 2);
  h.history.back(); await h.pump();
  assert.equal(h.view.tool, undefined); assert.equal(h.position, 1);
  h.history.go(1); await h.pump();
  assert.equal(h.view.tool, "phone"); assert.equal(h.view.roleId, "joye");
  h.owner.dispose();
});

test("a superseded search intent cannot change route or history after leave confirmation", async () => {
  const h = harness();
  await h.owner.openView({ kind: "role-detail", roleId: "joye", imageKey: "", draftId: "" });
  h.setEditor({ key: "role:joye:edit", lifetime: 1, label: "Joye", dirty: true, discard() {} });
  let current = true;
  const pending = h.owner.openRole("other", () => current);
  assert.equal(h.view.roleId, "joye"); assert.equal(h.position, 1);
  current = false;
  await h.guard.confirmLeave();
  assert.equal(await pending, false);
  assert.equal(h.view.roleId, "joye"); assert.equal(h.view.kind, "role-detail"); assert.equal(h.position, 1);
  h.owner.dispose();
});

test("account history accepts only scoped existing incarnations and strips destinations when leaving or resetting", async () => {
  const h = harness(), target = { accountId: "account", version: "incarnation" };
  await h.owner.openView({ kind: "role-detail", roleId: "joye", imageKey: "", draftId: "" });
  h.owner.setRoleTab("accounts"); h.owner.openAccount(target);
  const account = h.overlays.register({ dismiss() { h.owner.closeAccount(); account.unregister(); } });
  assert.deepEqual(h.view.account, target);
  h.history.back(); await h.pump();
  assert.equal(h.view.account, undefined);
  h.history.go(1); await h.pump();
  assert.deepEqual(h.view.account, target);
  const restored = h.overlays.register({ dismiss() { h.owner.closeAccount(); restored.unregister(); } });
  assert.equal(h.position, 2);
  h.owner.closeAccount(); restored.unregister(); await h.pump();
  await h.owner.openView({ kind: "settings", roleId: "", imageKey: "", draftId: "" });
  assert.equal(h.view.account, undefined); assert.equal(h.view.roleTab, undefined);
  assert.equal(Object.hasOwn(h.history.state, "account"), false);
  await h.owner.openView({ kind: "role-detail", roleId: "joye", imageKey: "", draftId: "" });
  h.owner.openAccount(target);
  const again = h.overlays.register({ dismiss() { h.owner.closeAccount(); again.unregister(); } });
  h.owner.pop({ ...h.history.state, account: { accountId: target.accountId, version: null } });
  assert.deepEqual(h.view, webRoleListView(), "a creation sentinel cannot restore as an existing destination");
  assert.equal(Object.hasOwn(h.history.state, "account"), false);
  assert.equal(Object.hasOwn(h.history.state, "roleTab"), false);
  again.unregister(); h.owner.dispose();
});

test("plugin history strips unrelated settings targets and rejects missing schema identity", async () => {
  const h = harness(), pluginConfig = { epoch: "epoch", candidateRef: "candidate", schemaRevision: "schema" };
  await h.owner.openView({ ...webRoleListView(), kind: "settings", settingsSection: "plugins", pluginConfig });
  assert.deepEqual(h.history.state.pluginConfig, pluginConfig);
  await h.owner.openView({ ...h.view, settingsSection: "about" });
  assert.equal(h.view.pluginConfig, undefined);
  assert.equal(Object.hasOwn(h.history.state, "pluginConfig"), false);
  await h.owner.openView({ ...webRoleListView(), kind: "settings", settingsSection: "plugins", pluginConfig });
  h.owner.pop({ ...h.history.state, pluginConfig: { ...pluginConfig, schemaRevision: "" } });
  assert.deepEqual(h.view, webRoleListView());
  assert.equal(Object.hasOwn(h.history.state, "pluginConfig"), false);
  h.owner.dispose();
});

test("mobile overview and model navigation retain the same dirty role editor, while invalid presentation history returns to its mobile root", async () => {
  const root: WebViewState = { ...webRoleListView(), mobilePage: "chats" };
  const h = harness(root);
  await h.owner.openView({ kind: "role-detail", roleId: "joye", imageKey: "", draftId: "", mobilePage: "role-overview" });
  let discarded = 0;
  h.setEditor({ key: "role:joye:edit", lifetime: 1, label: "Joye", dirty: true, discard() { discarded++; } });
  h.owner.setRoleTab("profile");
  assert.equal(h.view.mobilePage, undefined, "opening the editor must leave the overview presentation");
  await h.owner.openView({ ...h.view, mobilePage: "role-model" });
  assert.equal(h.guard.getSnapshot(), null);
  h.history.back(); await h.pump();
  assert.equal(h.view.roleTab, "profile"); assert.equal(h.view.mobilePage, undefined); assert.equal(discarded, 0);
  const leaving = h.owner.openView({ ...root, kind: "settings", mobilePage: "settings-home" });
  assert.ok(h.guard.getSnapshot()); h.guard.cancelLeave(); assert.equal(await leaving, false);
  assert.equal(h.view.roleId, "joye"); assert.equal(discarded, 0);
  h.owner.pop({ ...h.history.state, kind: "chat", mobilePage: "settings-home" });
  assert.deepEqual(h.view, root, "a mobile destination cannot be restored under a different business kind");
  h.owner.dispose();
});

test("a mobile menu selection replaces its overlay without losing the underlying chat Back entry", async () => {
  const h = harness({ ...webRoleListView(), mobilePage: "chats" });
  await h.owner.openRole("joye"); h.owner.openTool("menu");
  const menu = h.overlays.register({ dismiss() { h.owner.closeTool(); menu.unregister(); } });
  assert.equal(h.position, 2);
  h.owner.openTool("search");
  assert.equal(h.view.tool, undefined, "unmount the menu before mounting its destination");
  menu.unregister(); await h.pump();
  assert.equal(h.view.tool, "search");
  const search = h.overlays.register({ dismiss() { h.owner.closeTool(); search.unregister(); } });
  assert.equal(h.position, 2);
  h.history.back(); await h.pump();
  assert.equal(h.position, 1); assert.equal(h.view.kind, "chat"); assert.equal(h.view.tool, undefined);
  h.history.go(1); await h.pump();
  assert.equal(h.view.tool, "search");
  const restored = h.overlays.register({ dismiss() { h.owner.closeTool(); restored.unregister(); } });
  assert.equal(h.position, 2, "Forward restores the destination without an extra overlay entry");
  h.history.back(); await h.pump(); h.history.back(); await h.pump();
  assert.deepEqual(h.view, { ...webRoleListView(), mobilePage: "chats" });
  h.owner.dispose();
});

test("opening a chat image from the native mobile menu removes the menu before the image is shown", async () => {
  const h = harness(); await h.owner.openRole("joye"); h.owner.openTool("menu");
  const menu = h.overlays.register({ dismiss() { h.owner.closeTool(); menu.unregister(); } });
  h.owner.openImage("image:1");
  assert.equal(h.view.tool, undefined); assert.equal(h.view.imageKey, "");
  menu.unregister(); await h.pump();
  assert.equal(h.view.tool, undefined); assert.equal(h.view.imageKey, "image:1");
  const image = h.overlays.register({ dismiss() { h.owner.closeImage(); image.unregister(); } });
  h.history.back(); await h.pump();
  assert.equal(h.position, 1); assert.equal(h.view.kind, "chat"); assert.equal(h.view.imageKey, "");
  h.owner.dispose();
});
