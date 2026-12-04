import assert from "node:assert/strict";
import { test } from "node:test";
import { roleHarness } from "../roles/roleTestHarness";
import { createClientLeaveGuard } from "../navigation/clientLeaveGuard";
import { createPhoneWorkspace } from "./phoneWorkspace";
import { conversation, member } from "./phoneTestFixtures";

const settle = () => new Promise<void>(resolve => setImmediate(resolve));
async function setup() {
  const harness = roleHarness();
  harness.services.sessions.resetConnection({ connectionId: "first", epoch: "epoch" });
  const owner = createPhoneWorkspace(harness.services);
  owner.connect(true); owner.openRole("joye");
  (await harness.next("accounts.list")).ok({ accounts: [] });
  (await harness.next("phone.conversations.list")).ok({ conversations: [conversation()] });
  await settle();
  return { ...harness, owner };
}

test("note and hidden member drafts survive internal pages; leaving the conversation confirms every exact child", async () => {
  const { owner, next } = await setup();
  const threadId = conversation().thread_id;
  const note = owner.openDraft("note", threadId);
  (await next("phone.conversation.note")).ok({ thread_id: threadId, note: "stored" });
  await settle(); owner.edit(note, "note", "local note");
  owner.navigate({ kind: "member", accountId: "account", threadId, senderId: "A", from: "chat" });
  (await next("phone.member.profile")).ok({ member: member("A") });
  await settle();
  const a = owner.getSnapshot().drafts.find(draft => draft.senderId === "A")!.identity;
  owner.edit(a, "brief", "local A");
  owner.navigate({ kind: "member", accountId: "account", threadId, senderId: "B", from: "info" });
  (await next("phone.member.profile")).ok({ member: member("B") });
  await settle();
  const b = owner.getSnapshot().drafts.find(draft => draft.senderId === "B")!.identity;
  owner.edit(b, "profile", "local B");
  assert.deepEqual(owner.retainedEditors({ kind: "chat", accountId: "account", threadId }), [note, a, b]);
  assert.deepEqual(owner.retainedEditors({ kind: "home" }), []);
  const guard = createClientLeaveGuard(() => ({ lifetime: "auth", editorSources: [owner.editorSource] }));
  const leaving = guard.request({ retainedEditors: [], commit() { owner.navigate({ kind: "home" }); } });
  assert.equal(guard.getSnapshot()?.labels.length, 3);
  assert.equal(owner.getSnapshot().drafts[0].fields.note, "local note");
  assert.equal(await guard.confirmLeave(), true);
  assert.equal(await leaving, true);
  assert.deepEqual(owner.getSnapshot().drafts, []);
  owner.dispose();
});

test("unrelated account publication and an event gap preserve a definitive note save", async () => {
  const { owner, services, next } = await setup(), threadId = conversation().thread_id;
  try {
    const note = owner.openDraft("note", threadId);
    (await next("phone.conversation.note")).ok({ thread_id: threadId, note: "stored" }); await settle();
    owner.edit(note, "note", "submitted");
    const saving = owner.save(note), write = await next("phone.conversation.note.save");
    services.sessions.receive({ method: "accounts.updated", connection_id: "first", epoch: "epoch", watermark: 2, payload: { account_id: "unrelated" } });
    assert.equal(owner.getSnapshot().drafts[0].pending, true);
    assert.equal(owner.getSnapshot().drafts[0].unknown, false);
    owner.edit(note, "note", "typed later");
    write.ok({ thread_id: threadId, note: "submitted" });
    assert.equal(await saving, true);
    assert.equal(owner.getSnapshot().drafts[0].fields.note, "typed later");
    assert.equal(owner.getSnapshot().drafts[0].notice, "已保存");
  } finally { owner.dispose(); }
});

test("open information reconciles its members, activity and listening after account publication", async () => {
  const { owner, services, next } = await setup(), threadId = conversation().thread_id;
  const listening = { thread_id: threadId, enabled: true, daily_cap: null, default_daily_cap: 10, toggles: [] };
  try {
    owner.navigate({ kind: "info", accountId: "account", threadId });
    (await next("phone.conversation.note")).ok({ thread_id: threadId, note: "stored" });
    (await next("phone.listening.state")).ok(listening);
    (await next("phone.conversation.activity")).ok({ thread_id: threadId, recent_activity: "activity" });
    (await next("phone.conversation.members")).ok({ thread_id: threadId, members: [member("A")] }); await settle();
    const note = owner.getSnapshot().drafts.find(draft => draft.kind === "note")!.identity;
    owner.edit(note, "note", "local note");
    const switching = owner.setListening(threadId, false), toggle = await next("phone.listening.set");
    services.sessions.receive({ method: "accounts.updated", connection_id: "first", epoch: "epoch", watermark: 1, payload: { account_id: "unrelated" } });
    (await next("accounts.list")).ok({ accounts: [] });
    (await next("phone.conversations.list")).ok({ conversations: [conversation()] }); await settle();
    (await next("phone.conversation.note")).ok({ thread_id: threadId, note: "remote note" });
    (await next("phone.conversation.activity")).ok({ thread_id: threadId, recent_activity: "restored activity" });
    (await next("phone.conversation.members")).ok({ thread_id: threadId, members: [member("A"), member("B")] }); await settle();
    assert.equal(owner.getSnapshot().drafts.find(draft => draft.kind === "cap")?.pending, true);
    toggle.ok({ ...listening, enabled: false });
    assert.equal(await switching, true);
    assert.equal(owner.getSnapshot().view.kind, "info");
    assert.equal(owner.getSnapshot().activity, "restored activity");
    assert.equal(owner.getSnapshot().members.length, 2);
    assert.equal(owner.getSnapshot().listening?.enabled, false);
    assert.equal(owner.getSnapshot().drafts.find(draft => draft.identity === note)?.fields.note, "local note");
    services.sessions.disconnect();
    services.sessions.resetConnection({ connectionId: "second", epoch: "epoch" });
    (await next("accounts.list")).ok({ accounts: [] });
    (await next("phone.conversations.list")).ok({ conversations: [conversation()] }); await settle();
    (await next("phone.conversation.note")).ok({ thread_id: threadId, note: "remote note" });
    (await next("phone.listening.state")).ok({ ...listening, enabled: false });
    (await next("phone.conversation.activity")).ok({ thread_id: threadId, recent_activity: "after reconnect" });
    (await next("phone.conversation.members")).ok({ thread_id: threadId, members: [member("B")] }); await settle();
    assert.equal(owner.getSnapshot().activity, "after reconnect");
    assert.deepEqual(owner.getSnapshot().members.map(item => item.sender_id), ["B"]);
    const reading = owner.readInfo(threadId), lateActivity = await next("phone.conversation.activity"), lateMembers = await next("phone.conversation.members");
    owner.navigate({ kind: "chat", accountId: "account", threadId });
    lateActivity.ok({ thread_id: threadId, recent_activity: "late from previous page" });
    lateMembers.ok({ thread_id: threadId, members: [member("A")] }); await reading;
    assert.equal(owner.getSnapshot().activity, "after reconnect");
  } finally { owner.dispose(); }
});

test("authoritative thread loss retires its draft and prevents a late accepted response from restoring it", async () => {
  const { owner, next } = await setup(), threadId = conversation().thread_id;
  try {
    const note = owner.openDraft("note", threadId);
    (await next("phone.conversation.note")).ok({ thread_id: threadId, note: "before" }); await settle();
    owner.edit(note, "note", "submitted");
    const saving = owner.save(note), write = await next("phone.conversation.note.save");
    const refreshing = owner.refresh();
    (await next("accounts.list")).ok({ accounts: [] });
    (await next("phone.conversations.list")).ok({ conversations: [] }); await refreshing;
    write.ok({ thread_id: threadId, note: "submitted" });
    assert.equal(await saving, false);
    assert.equal(owner.getSnapshot().drafts.length, 0);
    assert.equal(owner.getSnapshot().conversations?.length, 0);
  } finally { owner.dispose(); }
});

test("same-conversation chat and member pages retain current listening reads for the return to information", async () => {
  const { owner, services, next, pending } = await setup(), threadId = conversation().thread_id;
  const listening = { thread_id: threadId, enabled: true, daily_cap: null, default_daily_cap: 10, toggles: [] };
  const info = { kind: "info" as const, accountId: "account", threadId };
  try {
    owner.navigate(info);
    (await next("phone.conversation.note")).ok({ thread_id: threadId, note: "stored" });
    (await next("phone.listening.state")).ok(listening);
    (await next("phone.conversation.activity")).ok({ thread_id: threadId, recent_activity: "activity" });
    (await next("phone.conversation.members")).ok({ thread_id: threadId, members: [member("A")] }); await settle();
    const cap = owner.getSnapshot().drafts.find(draft => draft.kind === "cap")!.identity;
    owner.edit(cap, "cap", "25");
    owner.navigate({ kind: "chat", accountId: "account", threadId });
    services.sessions.receive({ method: "accounts.updated", connection_id: "first", epoch: "epoch", watermark: 1, payload: { account_id: "unrelated" } });
    (await next("accounts.list")).ok({ accounts: [] });
    (await next("phone.conversations.list")).ok({ conversations: [conversation()] }); await settle();
    (await next("phone.conversation.note")).ok({ thread_id: threadId, note: "stored" });
    (await next("phone.listening.state")).ok(listening); await settle();
    assert.equal(owner.getSnapshot().listening?.enabled, true);

    owner.navigate({ kind: "member", accountId: "account", threadId, senderId: "A", from: "info" });
    (await next("phone.member.profile")).ok({ member: member("A") }); await settle();
    const older = owner.readDraft(cap), oldRead = await next("phone.listening.state");
    const newer = owner.readDraft(cap), newRead = await next("phone.listening.state");
    const current = { ...listening, default_daily_cap: 42, toggles: [{ enabled: true, operator: "user", at: "2026-12-04T12:00:00Z" }] };
    newRead.ok(current); await newer;
    oldRead.ok({ ...listening, enabled: false }); await older;
    owner.navigate(info);
    (await next("phone.conversation.activity")).ok({ thread_id: threadId, recent_activity: "activity" });
    (await next("phone.conversation.members")).ok({ thread_id: threadId, members: [member("A")] }); await settle();
    assert.deepEqual(owner.getSnapshot().listening, current);
    assert.equal(owner.getSnapshot().drafts.find(draft => draft.identity === cap)?.fields.cap, "25");
    assert.equal(pending.some(request => request.method === "phone.listening.state"), false);
  } finally { owner.dispose(); }
});

test("member writes patch only edited fields and preserve typing after submission and remote rereads", async () => {
  const { owner, next } = await setup(), threadId = conversation().thread_id;
  const identity = owner.openDraft("member", threadId, "A");
  (await next("phone.member.profile")).ok({ member: member("A") });
  await settle(); owner.edit(identity, "brief", "submitted");
  const saving = owner.save(identity), request = await next("phone.member.profile.save");
  assert.deepEqual(request.payload, { role_id: "joye", thread_id: threadId, sender_id: "A", brief: "submitted" });
  owner.edit(identity, "brief", "later");
  request.ok({ member: { ...member("A"), brief: "submitted", profile: "other client" } });
  assert.equal(await saving, true);
  assert.deepEqual(owner.getSnapshot().drafts[0].fields, { brief: "later", profile: "other client" });
  const older = owner.readDraft(identity), first = await next("phone.member.profile");
  const newer = owner.readDraft(identity), second = await next("phone.member.profile");
  second.ok({ member: { ...member("A"), brief: "submitted", profile: "newest" } });
  await newer;
  first.ok({ member: member("A") }); await older;
  assert.deepEqual(owner.getSnapshot().drafts[0].fields, { brief: "later", profile: "newest" });
  owner.dispose();
});

test("accepted listening changes guard close and remain unknown after disconnect, discard and reopen", async () => {
  const { owner, services, next, pending } = await setup(), threadId = conversation().thread_id;
  const identity = owner.openDraft("cap", threadId);
  const listening = { thread_id: threadId, enabled: false, daily_cap: null, default_daily_cap: 10, toggles: [] };
  (await next("phone.listening.state")).ok(listening); await settle();
  owner.edit(identity, "cap", "-1");
  assert.equal(await owner.save(identity), false);
  assert.equal(owner.getSnapshot().drafts[0].unknown, false);
  owner.edit(identity, "cap", "");
  const switching = owner.setListening(threadId, true), accepted = await next("phone.listening.set");
  assert.equal(owner.editorSource.getSnapshot()[0].pending, true);
  assert.throws(() => owner.close(), /确认/);
  await assert.rejects(async () => owner.editorSource.getSnapshot()[0].discard(), /尚未完成/);
  services.sessions.disconnect(); accepted.reject(new Error("lost after acceptance"));
  assert.equal(await switching, false);
  owner.editorSource.getSnapshot()[0].discard(); owner.close();
  services.sessions.resetConnection({ connectionId: "second", epoch: "epoch" });
  owner.openRole("joye");
  (await next("accounts.list")).ok({ accounts: [] });
  (await next("phone.conversations.list")).ok({ conversations: [conversation()] }); await settle();
  const reopened = owner.openDraft("cap", threadId);
  (await next("phone.listening.state")).ok(listening); await settle();
  assert.notEqual(reopened, identity);
  assert.equal(owner.getSnapshot().drafts[0].unknown, true);
  assert.equal(await owner.setListening(threadId, true), false);
  assert.equal(pending.some(request => request.method === "phone.listening.set"), false);
  owner.dispose();
});

test("authorization replacement closes the old workspace without reading its role or accepting its late write", async () => {
  const { owner, services, next, pending } = await setup(), threadId = conversation().thread_id;
  const identity = owner.openDraft("note", threadId);
  (await next("phone.conversation.note")).ok({ thread_id: threadId, note: "before" });
  await settle(); owner.edit(identity, "note", "old scope");
  const saving = owner.save(identity), accepted = await next("phone.conversation.note.save");
  await services.sessions.identify();
  assert.equal(owner.getSnapshot().roleId, "");
  assert.deepEqual(owner.getSnapshot().drafts, []);
  assert.equal(pending.some(request => request.method === "accounts.list" || request.method === "phone.conversations.list"), false);
  accepted.ok({ thread_id: threadId, note: "old scope" });
  assert.equal(await saving, false);
  assert.deepEqual(owner.getSnapshot().drafts, []);
  owner.dispose();
});
