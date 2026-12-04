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
