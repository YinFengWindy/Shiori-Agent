/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientHost, ClientFileSelection } from "../platform/ClientHost";
import type { ClientPreparedAttachment } from "../api/responses.generated";
import { createClientResources } from "../resources/clientResources";
import { clearChatAttachmentScope, getPreparingAttachments, prepareChatAttachments, removePreparingAttachment, retryPreparingAttachment } from "./chatAttachmentPreparation";
import { clearChatDraftScope, getChatDraft, getChatDraftKey } from "./chatDraftStore";

function deferred<T>() { let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  return { promise: new Promise<T>((yes, no) => { resolve = yes; reject = no; }), resolve, reject }; }
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function prepared(id: string): ClientPreparedAttachment { return { attachment_id: id, purpose: "chat", expires_at: "later",
  resource: { id: `resource-${id}`, version: "1", name: "notes.txt", kind: "file", mime_type: "text/plain", size_bytes: 4, source_id: null, availability: "available", url: `/media/${id}` } }; }
function fixture(scope: string) {
  const cache = createClientResources(), released: string[] = [], discarded: string[] = [], calls: string[] = [];
  const pending: ReturnType<typeof deferred<ClientPreparedAttachment>>[] = [];
  const selection: ClientFileSelection = { id: "selection", name: "notes.txt", size: 4, mime_type: "", previewUrl: null };
  const host: ClientHost = { assetUrl: cache.url, mediaInfo: cache.get, subscribeResources: cache.subscribe, resourceSnapshot: cache.getSnapshot,
    draftScope: scope, filePolicy: async purpose => ({ purpose, extensions: ["txt"], mime_types: ["text/plain"], max_file_bytes: 32 * 1024 * 1024, max_count: 8, max_image_pixels: 40_000_000 }),
    selectFiles: async () => [selection], importFiles: async () => [selection],
    prepareFile: async (_file, context) => { calls.push(("roleId" in context ? context.roleId : "") ?? ""); const work = deferred<ClientPreparedAttachment>(); pending.push(work); return work.promise; },
    releaseSelection: item => { released.push(item.id); }, registerAttachment: cache.registerAttachment,
    describeAttachments: async () => {},
    discardAttachments: async ids => { discarded.push(...ids); }, saveResource: async () => ({status:"saved"}), openResource: async () => {}, openExternal: async () => {}, reportError: () => {} };
  return { host, selection, cache, released, discarded, calls, pending, key: getChatDraftKey("first", scope)!,
    close() { clearChatAttachmentScope(scope); clearChatDraftScope(scope); } };
}

test("file preparation blocks immediately, retains failed text for retry, and completes only its original draft", async () => {
  const f = fixture("prepare-test");
  try {
    const work = prepareChatAttachments(f.key, [f.selection], f.host, "first");
    assert.equal(getPreparingAttachments(f.key).length, 1); // Before the policy request settles.
    await tick(); f.pending[0].reject(new Error("upload interrupted")); await work;
    assert.equal(getPreparingAttachments(f.key)[0].status, "failed");
    assert.deepEqual(getChatDraft(f.key).attachments, []);
    retryPreparingAttachment(f.key, getPreparingAttachments(f.key)[0].id);
    await tick(); f.pending[1].resolve(prepared("ready")); await tick();
    assert.deepEqual(f.calls, ["first", "first"]);
    assert.deepEqual(getChatDraft(f.key).attachments, ["ready"]);
    assert.deepEqual(getChatDraft(getChatDraftKey("second", "prepare-test")).attachments, []);
    assert.equal(getPreparingAttachments(f.key).length, 0);
    assert.equal(f.cache.get("ready")?.name, "notes.txt");
    assert.deepEqual(f.released, ["selection"]);
  } finally { f.close(); }
});

test("removed or revoked in-flight preparation cannot populate the draft or resource cache", async () => {
  const f = fixture("revoke-test");
  try {
    const work = prepareChatAttachments(f.key, [f.selection], f.host, "first");
    await tick(); removePreparingAttachment(f.key, getPreparingAttachments(f.key)[0].id);
    f.pending[0].resolve(prepared("late")); await work;
    assert.deepEqual(f.discarded, ["late"]);
    assert.equal(f.cache.get("late"), undefined);
    const next = prepareChatAttachments(f.key, [{ ...f.selection, id: "second" }], f.host, "first");
    await tick(); clearChatAttachmentScope("revoke-test");
    f.pending[1].resolve(prepared("revoked")); await next;
    assert.deepEqual(getChatDraft(f.key).attachments, []);
    assert.deepEqual(f.discarded, ["late", "revoked"]);
    assert.equal(f.cache.get("revoked"), undefined);
  } finally { f.close(); }
});
