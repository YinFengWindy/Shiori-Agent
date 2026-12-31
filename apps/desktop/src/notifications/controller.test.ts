import assert from "node:assert/strict";
import { test } from "node:test";
import type { NotificationHead, NotificationItem, NotificationSnapshot } from "../bridge/clientResources.generated.js";
import type { NotificationDestination } from "./contract.js";
import { DesktopMessageNotifications, type MessageNotificationHost } from "./controller.js";
import type { ToastContent } from "./groups.js";
import type { NotificationCheckpoint } from "./store.js";

function head(role = "a", seq = -1): NotificationHead {
  return { role_id: role, session_key: `role:${role}`, generation: "one", head_seq: seq, read_through_seq: -1, revision: 0 };
}

function item(seq: number): NotificationItem {
  return { message_id: `msg${seq}`, seq, role_name: "吟风", preview: `preview${seq}`, kind: "text", image: null, avatar: null };
}

function harness() {
  const snapshot: NotificationSnapshot = { instance_id: "local", sessions: [head()] };
  const history = new Map<string, ToastContent>();
  const shown: ToastContent[] = [];
  const opened: NotificationDestination[] = [];
  const errors: unknown[] = [];
  const data = new Map<string, NotificationItem[]>();
  let disk: NotificationCheckpoint | null = null;
  let stale = 0;
  const host: MessageNotificationHost = {
    feed: {
      async sync() { return structuredClone(snapshot); },
      async page(scope, after, ids) {
        const rows = (data.get(scope.session_key) ?? []).filter(row => row.seq > scope.read_through_seq);
        const items = rows.filter(row => row.seq > after && row.seq <= scope.head_seq).slice(0, 32);
        return { items, active: rows.filter(row => ids.includes(row.message_id)),
          scanned_through: items.length === 32 ? items.at(-1)!.seq : scope.head_seq, read_through_seq: scope.read_through_seq };
      },
    },
    store: { load: () => structuredClone(disk), save: value => { disk = structuredClone(value); } },
    toasts: {
      async contains(group) { return history.has(group.roleId); },
      async remove(group) { history.delete(group.roleId); },
      async show(group, toast) {
        if (toast.quiet && !history.has(group.roleId)) return false;
        shown.push(toast);
        history.set(group.roleId, toast);
        return true;
      },
    },
    isViewing: () => false,
    openChat: target => opened.push(target),
    unavailable: () => { stale += 1; },
    onError: error => errors.push(error),
  };
  const restart = () => new DesktopMessageNotifications(host);
  const controller = restart();
  return { host, snapshot, data, shown, history, opened, errors, restart, controller,
    first: snapshot.sessions[0]!, saved: () => disk!, stale: () => stale };
}

const ready = { method: "bridge.ready" };

test("atomic first snapshot stays quiet but a racing update and a later session's seq zero are consumed", async () => {
  const h = harness();
  h.first.head_seq = 11;
  h.data.set("role:a", [item(9), item(14)]);
  const sync = h.host.feed.sync;
  h.host.feed.sync = async () => {
    const baseline = await sync();
    h.host.feed.sync = sync;
    h.first.head_seq = 14;
    h.snapshot.sessions.push(head("b", 0));
    h.data.set("role:b", [item(0)]);
    void h.controller.handleEvent({ method: "chat.message" });
    return baseline;
  };
  await h.controller.handleEvent(ready);
  assert.deepEqual(h.shown.map(row => row.body), ["preview14", "preview0"]);
  assert.deepEqual(h.saved().snapshot, h.snapshot);
  assert.deepEqual(h.errors, []);
});

test("replay spans bounded pages and gaps, never advances past a native failure, and keeps only 32 compact targets", async () => {
  const h = harness();
  await h.controller.handleEvent(ready);
  h.first.head_seq = 151;
  h.data.set("role:a", Array.from({ length: 76 }, (_, index) => item(2 * index)));
  const show = h.host.toasts.show;
  h.host.toasts.show = async () => { throw new Error("permission denied"); };
  await h.controller.wake();
  assert.equal(h.saved().snapshot.sessions[0]!.head_seq, -1);
  assert.equal(h.errors.length, 1);
  h.host.toasts.show = show;
  await h.restart().handleEvent(ready);
  assert.equal(h.shown.length, 1);
  assert.match(h.shown[0]!.body, /preview150/);
  assert.equal(h.saved().toasts[0]!.messages.length, 32);
  assert.equal(h.saved().snapshot.sessions[0]!.head_seq, 151);
  assert.doesNotMatch(JSON.stringify(h.saved()), /preview|吟风/);
  await h.restart().handleEvent(ready);
  assert.equal(h.shown.length, 1);
});

test("an interrupted checkpoint replays into the same native group and does not starve a different role", async () => {
  const h = harness();
  await h.controller.handleEvent(ready);
  h.first.head_seq = 0;
  h.data.set("role:a", [item(0)]);
  h.snapshot.sessions.push(head("b", 3));
  h.data.set("role:b", [item(3)]);
  const save = h.host.store.save;
  h.host.store.save = state => {
    if (state.toasts.some(toast => toast.roleId === "a")) {
      assert.equal(h.history.get("a")?.body, "preview0");
      throw new Error("disk full");
    }
    save(state);
  };
  await h.controller.wake();
  assert.equal(h.saved().snapshot.sessions.find(row => row.role_id === "a")!.head_seq, -1);
  assert.equal(h.saved().toasts[0]!.roleId, "b");
  h.host.store.save = save;
  await h.restart().handleEvent(ready);
  assert.equal(h.history.size, 2);
  assert.equal(h.saved().toasts.length, 2);
  assert.deepEqual(h.shown.map(toast => toast.body), ["preview0", "preview3", "preview0"]);
});

test("shared reads, edits and deleted rows quietly rebuild only the remaining alerts across restart", async () => {
  const h = harness();
  await h.controller.handleEvent(ready);
  h.first.head_seq = 8;
  const rows = [item(1), item(5), item(7)];
  h.data.set("role:a", rows);
  await h.controller.handleEvent({ method: "session.updated" });
  assert.deepEqual(h.saved().toasts[0]!.messages.map(row => row.seq), [1, 5, 7]);
  h.first.read_through_seq = 2;
  await h.controller.handleEvent({ method: "notifications.changed" });
  assert.deepEqual(h.saved().toasts[0]!.messages.map(row => row.seq), [5, 7]);
  rows.pop();
  rows[1]!.preview = "edited";
  h.first.revision++;
  await h.controller.wake();
  assert.equal(h.history.get("a")?.body, "edited");
  assert.deepEqual(h.shown.map(row => row.quiet), [false, true, true]);
  h.first.read_through_seq = 5;
  await h.restart().handleEvent(ready);
  assert.equal(h.history.size, 0);
  assert.deepEqual(h.saved().toasts, []);
});

test("per-session cursors and suppression remain independent inside a shared role group", async () => {
  const h = harness();
  const other = { ...head(), session_key: "second" };
  h.snapshot.sessions.push(other);
  await h.controller.handleEvent(ready);
  h.host.isViewing = (role, key) => role === "a" && key === "role:a";
  h.first.head_seq = 7;
  other.head_seq = 0;
  h.data.set("role:a", [item(7)]);
  h.data.set("second", [item(0)]);
  await h.controller.wake();
  assert.equal(h.history.get("a")!.body, "preview0");
  h.host.isViewing = () => false;
  h.first.head_seq = 8;
  h.data.get("role:a")!.push(item(8));
  await h.controller.wake();
  assert.deepEqual(h.saved().toasts[0]!.messages.map(row => row.seq), [0, 8]);
  assert.equal(h.history.size, 1);
  h.first.read_through_seq = 8;
  await h.controller.wake();
  assert.deepEqual(h.saved().toasts[0]!.messages.map(row => row.seq), [0]);
});

test("dismissal does not mark read or let a late edit or new message resurrect a dismissed target", async () => {
  const h = harness();
  await h.controller.handleEvent(ready);
  h.first.head_seq = 0;
  h.data.set("role:a", [item(0)]);
  await h.controller.wake();
  h.history.clear();
  h.first.revision++;
  h.data.get("role:a")![0]!.preview = "edited";
  await h.controller.wake();
  assert.equal(h.shown.length, 1);
  assert.equal(h.saved().toasts.length, 0);
  assert.equal(h.saved().snapshot.sessions[0]!.read_through_seq, -1);
  h.first.head_seq++;
  h.data.get("role:a")!.push(item(1));
  await h.controller.wake();
  assert.equal(h.history.get("a")?.body, "preview1");
});

test("a read during pagination prunes earlier pages; disconnect invalidates in-flight projections", async () => {
  const h = harness();
  await h.controller.handleEvent(ready);
  h.first.head_seq = 32;
  h.data.set("role:a", Array.from({ length: 33 }, (_, index) => item(index)));
  const page = h.host.feed.page;
  h.host.feed.page = async (...args) => {
    const result = await page(...args);
    h.controller.disconnect();
    return result;
  };
  await h.controller.wake();
  assert.equal(h.saved().snapshot.sessions[0]!.head_seq, -1);
  h.host.feed.page = async (...args) => ({ ...await page(...args), read_through_seq: args[1] < 0 ? -1 : 31 });
  await h.controller.handleEvent(ready);
  assert.deepEqual(h.shown.map(row => row.body), ["preview32"]);
});

test("known stale clicks never reroute across deleted messages, replaced generations, missing roles or instances", async () => {
  for (const invalidation of ["deleted", "generation", "role", "instance"]) {
    const h = harness();
    await h.controller.handleEvent(ready);
    h.first.head_seq = 0;
    h.data.set("role:a", [item(0)]);
    await h.controller.wake();
    const token = h.history.get("a")!.token;
    if (invalidation === "deleted") h.data.clear();
    if (invalidation === "generation") h.first.generation = "two";
    if (invalidation === "role") h.snapshot.sessions = [];
    if (invalidation === "instance") h.snapshot.instance_id = "new";
    const next = h.restart();
    next.activate(token);
    await next.handleEvent(ready);
    assert.equal(h.stale(), 1);
    assert.deepEqual(h.opened, []);
    assert.equal(h.history.size, invalidation === "generation" ? 1 : 0);
    assert.ok(!h.saved().toasts.some(toast => toast.token === token));
  }
});

test("a read or deletion after an interrupted first post withdraws the orphan without publishing a speculative target", async () => {
  for (const deleted of [false, true]) {
    const h = harness();
    await h.controller.handleEvent(ready);
    const baseline = h.saved().snapshot;
    h.snapshot.sessions.push(head("other", 0));
    h.data.set("role:other", [item(0)]);
    const save = h.host.store.save;
    h.host.store.save = state => {
      if (state.toasts.length) throw new Error("interrupted after post");
      save(state);
    };
    await h.controller.wake();
    assert.equal(h.history.size, 1);
    assert.deepEqual(h.saved(), { snapshot: baseline, toasts: [], submitting: ["other"] });
    if (deleted) h.snapshot.sessions.pop();
    else h.snapshot.sessions[1]!.read_through_seq = 0;
    h.host.store.save = save;
    await h.restart().handleEvent(ready);
    assert.equal(h.shown.length, 1);
    assert.equal(h.history.size, 0);
    assert.deepEqual(h.saved().submitting, []);
  }
});
