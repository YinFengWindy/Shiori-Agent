import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ClientFileSelections } from "./clientFileSelections";
import type { ClientFilePolicy } from "../bridge/clientResources.generated";

const policy: ClientFilePolicy = { purpose: "chat", extensions: ["txt"], mime_types: ["text/plain"], max_file_bytes: 1024, max_count: 8, max_image_pixels: 0 };

// Native selection ownership and cancellation guard real file cleanup, not UI coverage.
test("native selection belongs to one window and cancellation discards only its unsubmitted late result", async () => {
  const directory = await mkdtemp(join(tmpdir(), "shiori-client-files-"));
  try {
    const source = join(directory, "note.txt"), imports = join(directory, "imports");
    await writeFile(source, "retained original");
    const owner = new ClientFileSelections(imports), [selection] = await owner.select(7, [source], policy);
    assert.equal(Object.values(selection).includes(source), false);
    await assert.rejects(owner.prepare(8, selection.id, policy, async () => "bad", async () => {}), /失效/);
    let received!: () => void, resume!: () => void;
    const arrived = new Promise<void>(resolve => { received = resolve; }), wait = new Promise<void>(resolve => { resume = resolve; });
    const discarded: string[] = [];
    const preparing = owner.prepare(7, selection.id, policy, async staged => {
      assert.equal(await readFile(staged, "utf8"), "retained original");
      received(); await wait; return "unsubmitted-ref";
    }, async result => { discarded.push(result); });
    await arrived;
    owner.release(7, selection.id); resume();
    await assert.rejects(preparing, /取消/);
    assert.deepEqual(discarded, ["unsubmitted-ref"]);
    assert.equal(await readFile(source, "utf8"), "retained original");
    assert.deepEqual(await readdir(join(imports, "client-files")), []);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("a changed selection is rejected before its bytes are submitted", async () => {
  const directory = await mkdtemp(join(tmpdir(), "shiori-client-selection-"));
  try {
    const source = join(directory, "note.txt");
    await writeFile(source, "original");
    const owner = new ClientFileSelections(join(directory, "imports")), [selection] = await owner.select(1, [source], policy);
    await writeFile(source, "replacement with different size");
    await assert.rejects(owner.prepare(1, selection.id, policy, async () => assert.fail("must not submit replacement"), async () => {}), /改变/);
    assert.equal(await readFile(source, "utf8"), "replacement with different size");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
