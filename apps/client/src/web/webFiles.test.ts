/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWebFiles } from "./webFiles";
import { createClientResources } from "../resources/clientResources";
import { createClientApi } from "../api/clientApi";
import type { ClientPreparedAttachment } from "../api/responses.generated";
const attachment: ClientPreparedAttachment = { attachment_id: "uploaded", purpose: "chat", expires_at: "later",
  resource: { id: "file-resource", version: "1", kind: "file", name: "notes.txt", mime_type: "text/plain", availability: "available", size_bytes: 5, source_id: null, url: "/api/resource/grant" } };

test("empty browser MIME text is uploaded as a file to the captured role, and released selections cannot be reused", async () => {
  const previous = globalThis.fetch;
  let requested = "", received: RequestInit | undefined;
  globalThis.fetch = async (input, init) => { requested = String(input); received = init; return Response.json(attachment); };
  try {
    const api = createClientApi(async () => { throw new Error("unexpected business request"); });
    const resources = createClientResources(), files = createWebFiles(api.request, resources);
    const [selection] = await files.importFiles([new File(["hello"], "notes.txt", { type: "" })], "chat");
    const prepared = await files.prepareFile(selection, { purpose: "chat", roleId: "captured-role" }, new AbortController().signal);
    assert.equal(prepared.attachment_id, "uploaded");
    assert.equal(new URL(requested, "https://test.invalid").searchParams.get("role_id"), "captured-role");
    assert.equal(received?.body instanceof File, true);
    assert.equal(new Headers(received?.headers).get("Content-Type"), "application/octet-stream");
    assert.equal(resources.get("uploaded"), undefined); // Only the owning queue may adopt a late result.
    files.releaseSelection(selection);
    await assert.rejects(files.prepareFile(selection, { purpose: "chat", roleId: "captured-role" }, new AbortController().signal), /失效/);
  } finally { globalThis.fetch = previous; }
});

test("a download description arriving after authorization reset cannot repopulate resources or start a download", async () => {
  let resolve!: (value: unknown) => void;
  const api = createClientApi((method) => new Promise(done => { resolve = value => done({ id: "request", type: "response", method, payload: value, error: null }); }));
  const resources = createClientResources(); resources.registerAttachment(attachment);
  const files = createWebFiles(api.request, resources), saving = files.saveResource("uploaded");
  resources.clear(); resolve({ resources: [attachment.resource] });
  await assert.rejects(saving, /授权已改变/);
  assert.equal(resources.get("file-resource"), undefined);
  const describing = files.describeAttachments(["uploaded"]);
  resources.clear(); resolve({ attachments: [attachment] }); await describing;
  assert.equal(resources.get("uploaded"), undefined);
  const current = files.describeAttachments(["uploaded"]);
  resolve({ attachments: [attachment] }); await current;
  assert.equal(resources.get("uploaded")?.id, "file-resource");
});
