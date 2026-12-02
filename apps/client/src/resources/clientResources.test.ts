/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { createClientResources } from "./clientResources";
import { collectChatImageHistoryFromMessages } from "../chat/chatImageHistory";
import { decodePreparedAttachment } from "./resourceDecoding";
import type { ClientMediaItem } from "../api/responses.generated";

test("resource renewal preserves original media slots and prepared identity; authorization reset drops aliases", () => {
  const cache = createClientResources();
  const missing: ClientMediaItem = { id: "missing", index: 0, version: "1", name: "gone.png", mime_type: "image/png", kind: "image", size_bytes: null, availability: "missing", source_id: null, url: null };
  const available: ClientMediaItem = { ...missing, id: "existing", index: 2, name: "live.png", availability: "available", url: "/grant/old" };
  cache.register(missing); cache.register(available);
  const before = collectChatImageHistoryFromMessages([{ id: "message", media_items: [missing, available] }]);
  const after = collectChatImageHistoryFromMessages([{ id: "message", media_items: [missing, { ...available, url: "/grant/new" }] }]);
  assert.deepEqual(after, before);
  assert.deepEqual(after.map(item => [item.historyKey, item.resourceId]), [["message:0", "missing"], ["message:2", "existing"]]);
  cache.registerAttachment({ attachment_id: "upload", resource: available, purpose: "chat", expires_at: "later" });
  cache.register({ ...available, url: "/grant/new" });
  assert.equal(cache.url("upload"), "/grant/new");
  const stable = cache.getSnapshot(); cache.register({ ...available, url: "/grant/new" }); assert.equal(cache.getSnapshot(), stable);
  cache.clear(); assert.equal(cache.get("upload"), undefined); assert.equal(cache.url("existing"), "");
});

test("HTTP file results use the generated deep resource contract", () => {
  assert.throws(() => decodePreparedAttachment({ attachment_id: "file", purpose: "chat", expires_at: "later", resource: { id: "id", url: "/grant" } }), /响应无效/);
});
