import assert from "node:assert/strict";
import { test } from "node:test";
import { roleHarness } from "../roles/roleTestHarness";
import { createPhoneMessageStream } from "./phoneMessageStream";
import { conversation, message } from "./phoneTestFixtures";

test("early live rows survive initial pages; each store uses its own older cursor and refresh replaces overlays", async () => {
  const { services, next } = roleHarness(), threadId = conversation().thread_id;
  services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  const said = createPhoneMessageStream(services, "joye", threadId, "conversation", true);
  const heard = createPhoneMessageStream(services, "joye", threadId, "listening", true);
  const first = said.refresh(), listening = heard.refresh();
  const page = await next("phone.conversation.messages"), heardPage = await next("phone.listening.messages");
  assert.equal(services.sessions.receive({ method: "phone.conversation.updated", connection_id: "connection", epoch: "epoch", watermark: 1,
    payload: { role_id: "joye", thread_id: threadId, conversation: conversation(), messages: [message("live", false, 30)] } }), true);
  page.ok({ thread_id: threadId, messages: [message("same")], has_more: true, next_before_seq: 300 });
  heardPage.ok({ thread_id: threadId, messages: [message("same", true, 20)], has_more: true, next_before_seq: 5 });
  await Promise.all([first, listening]);
  assert.deepEqual(said.getSnapshot().messages?.map(row => row.id), ["same", "live"]);
  assert.equal(heard.getSnapshot().messages?.[0].content, "heard:same");
  const olderSaid = said.loadOlder(), olderHeard = heard.loadOlder();
  const saidRequest = await next("phone.conversation.messages"), heardRequest = await next("phone.listening.messages");
  assert.equal(saidRequest.payload.before_seq, 300); assert.equal(heardRequest.payload.before_seq, 5);
  saidRequest.ok({ thread_id: threadId, messages: [message("old", false, 1)], has_more: false, next_before_seq: null });
  heardRequest.ok({ thread_id: threadId, messages: [message("old", true, 2)], has_more: false, next_before_seq: null });
  await Promise.all([olderSaid, olderHeard]);
  const refreshing = said.refresh();
  (await next("phone.conversation.messages")).ok({ thread_id: threadId, messages: [message("authoritative")], has_more: false, next_before_seq: null });
  await refreshing;
  assert.deepEqual(said.getSnapshot().messages?.map(row => row.id), ["authoritative"]);
  said.dispose(); heard.dispose();
});

test("authorization invalidation and unmount prevent stale older pages from publishing", async () => {
  const { services, next } = roleHarness(), threadId = conversation().thread_id;
  services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  const stream = createPhoneMessageStream(services, "joye", threadId, "conversation", true);
  const initial = stream.refresh();
  (await next("phone.conversation.messages")).ok({ thread_id: threadId, messages: [message("current")], has_more: true, next_before_seq: 9 });
  await initial;
  const older = stream.loadOlder(), old = await next("phone.conversation.messages");
  services.sessions.receive({ method: "identities.updated", connection_id: "connection", epoch: "epoch", watermark: 1, payload: {} });
  const authorized = await next("phone.conversation.messages");
  old.ok({ thread_id: threadId, messages: [message("old user flags")], has_more: false, next_before_seq: null });
  await older;
  assert.equal(stream.getSnapshot().messages, null);
  stream.dispose();
  authorized.ok({ thread_id: threadId, messages: [message("late")], has_more: false, next_before_seq: null });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(stream.getSnapshot().messages, null);
});
