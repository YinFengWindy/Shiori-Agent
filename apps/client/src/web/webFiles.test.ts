/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWebFiles } from "./webFiles";
import { createClientResources } from "../resources/clientResources";
import { createClientApi } from "../api/clientApi";
import type { ClientPreparedAttachment } from "../api/responses.generated";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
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

test("download waits for the complete authorized bytes and revocation during the fetch cannot dispatch a stale download", async () => {
  const view = await mountTestComponent(null);
  const previousFetch = globalThis.fetch, previousCreate = URL.createObjectURL, previousRevoke = URL.revokeObjectURL;
  const clicks: string[] = [], revoked: string[] = [], blobs: Blob[] = [];
  let body!: ReadableStreamDefaultController<Uint8Array>;
  let fetching!: () => void;
  let started = new Promise<void>(resolve => { fetching = resolve; });
  const api = createClientApi(async method => ({ id: "describe", type: "response", method, payload: { resources: [attachment.resource] }, error: null }));
  const resources = createClientResources(); resources.registerAttachment(attachment);
  const files = createWebFiles(api.request, resources);
  URL.createObjectURL = blob => { assert.ok(blob instanceof Blob); blobs.push(blob); return `blob:download-${blobs.length}`; };
  URL.revokeObjectURL = url => { revoked.push(url); };
  view.window.HTMLAnchorElement.prototype.click = function () { clicks.push(this.href); };
  globalThis.fetch = async (url, init) => {
    assert.equal(url, attachment.resource.url);
    assert.equal(init?.credentials, "same-origin");
    fetching();
    return new Response(new ReadableStream({ start(controller) { body = controller; } }));
  };
  try {
    const saving = files.saveResource("uploaded");
    await started;
    body.enqueue(new TextEncoder().encode("complete "));
    await Promise.resolve(); assert.deepEqual(clicks, []);
    body.enqueue(new TextEncoder().encode("card")); body.close();
    assert.deepEqual(await saving, { status: "download-requested" });
    assert.equal(await blobs[0].text(), "complete card");
    assert.deepEqual(clicks, ["blob:download-1"]);
    files.dispose(); assert.deepEqual(revoked, ["blob:download-1"]);

    started = new Promise<void>(resolve => { fetching = resolve; });
    const stale = files.saveResource("uploaded"); await started;
    resources.clear(); body.enqueue(new TextEncoder().encode("old authorization")); body.close();
    await assert.rejects(stale, /授权已改变/);
    assert.equal(blobs.length, 1); assert.equal(clicks.length, 1);
  } finally {
    files.dispose(); globalThis.fetch = previousFetch; URL.createObjectURL = previousCreate; URL.revokeObjectURL = previousRevoke;
    await view.cleanup();
  }
});
