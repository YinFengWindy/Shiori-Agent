import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadClientResource, readClientResource, saveClientResource } from "./clientResourceIO";
import type { ClientLocalResource } from "../bridge/clientResources.generated";

async function resource(path: string): Promise<ClientLocalResource> {
  const info = await stat(path, { bigint: true });
  return { path, canonical_path: await realpath(path), mime_type: "text/plain", name: "note.txt", size_bytes: Number(info.size),
    version: "snapshot-v1", device: info.dev.toString(), inode: info.ino.toString() };
}

test("native resource protocol resolves current ownership and serves text only as attachment", async () => {
  const directory = await mkdtemp(join(tmpdir(), "shiori-client-resource-"));
  try {
    const path = join(directory, "text.txt"); await writeFile(path, "actual bytes");
    const value = await resource(path);
    const resolve = async (ref: string) => { assert.equal(ref, "stable-owner-ref"); return value; };
    const response = await loadClientResource("shiori-asset://resource/stable-owner-ref", resolve);
    assert.equal(response.status, 200); assert.equal(await response.text(), "actual bytes");
    assert.match(response.headers.get("Content-Disposition") ?? "", /^attachment;/);
    assert.equal((await loadClientResource("shiori-asset://resource/stable-owner-ref?path=private", resolve)).status, 403);
    let reads = 0;
    await assert.rejects(readClientResource("stable-owner-ref", async () => {
      if (++reads > 1) throw new Error("owner removed");
      return value;
    }), /owner removed/);
    await writeFile(path, "changed source");
    await assert.rejects(readClientResource("stable-owner-ref", resolve), /改变/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("native save cancellation writes nothing and save uses the previewed immutable resource", async () => {
  const directory = await mkdtemp(join(tmpdir(), "shiori-client-save-"));
  try {
    const source = join(directory, "source.txt"), destination = join(directory, "saved.txt");
    await writeFile(source, "snapshot bytes");
    const value = await resource(source), resolve = async () => value;
    assert.equal(await saveClientResource("ref", resolve, async () => ({ canceled: true, filePath: "" })), false);
    assert.equal(await saveClientResource("ref", resolve, async () => ({ canceled: false, filePath: destination })), true);
    assert.equal(await readFile(destination, "utf8"), "snapshot bytes");
    assert.equal(await readFile(source, "utf8"), "snapshot bytes");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
