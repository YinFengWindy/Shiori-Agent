import assert from "node:assert/strict";
import { test } from "node:test";
import { phoneChatTimeline } from "./phoneChatTimeline";
import { message } from "./phoneTestFixtures";

test("complete time window waits for the bounding stream and keeps equal IDs from both stores", () => {
  const conversation = { messages: [message("same", false, 10), message("said", false, 30)], hasMore: true };
  const listening = { messages: [message("same", true, 20), message("heard", true, 40)], hasMore: true };
  const partial = phoneChatTimeline(conversation, listening);
  assert.equal(partial.olderFrom, "listening");
  assert.deepEqual(partial.messages.map(row => row.content), ["heard:same", "said:said", "heard:heard"]);
  const complete = phoneChatTimeline({ ...conversation, hasMore: false }, { messages: [message("older", true, 1), ...listening.messages], hasMore: false });
  assert.equal(complete.hasMore, false);
  assert.deepEqual(complete.messages.filter(row => row.id === "same").map(row => row.listened), [false, true]);
});
