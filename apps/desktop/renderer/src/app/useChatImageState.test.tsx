import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionPayload } from "@yinfengwindy/shiori-sdk";
import { useChatImageState } from "./useChatImageState";

test("a native plugin image update remains scoped to its captured session after switching roles", () => {
  const original: SessionPayload = { key: "role:joye", created_at: "", updated_at: "", last_consolidated: 0,
    metadata: {}, messages: [{ id: "joye:1", role: "assistant", content: "scene", media: ["old.png"] }] };
  let current: SessionPayload | null = original;
  const actions = useChatImageState({ updateCommittedActiveSession: update => { current = update(current); } });
  const message = { id: "joye:1", role: "assistant", content: "scene", media: ["new.png"] };
  actions.applyPluginImageUpdate(original.key, { session: original, message });
  assert.deepEqual(current?.messages[0]?.media, ["new.png"]);
  const other = { ...original, key: "role:other", messages: [{ id: "other:1", role: "assistant", content: "other", media: ["other.png"] }] };
  current = other;
  actions.applyPluginImageUpdate(original.key, { session: original, message });
  assert.equal(current, other);
});
