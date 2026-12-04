import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, stat, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { copyClientResourceForOpen, loadClientResource, readClientResource, saveClientResource } from "./clientResourceIO";
import { matchesClientSchema, type ClientLocalResource } from "../bridge/clientResources.generated";

async function resource(path: string): Promise<ClientLocalResource> {
  const info = await stat(path, { bigint: true });
  return { path, canonical_path: await realpath(path), mime_type: "text/plain", name: "note.txt", size_bytes: Number(info.size),
    version: "snapshot-v1", device: info.dev.toString(), inode: info.ino.toString(), read_limit_bytes: 32 * 1024 * 1024 };
}

function isLocalResource(value: unknown): value is ClientLocalResource {
  return matchesClientSchema("ClientLocalResource", value);
}

test("Windows reads a real Python resource descriptor while retaining device and inode isolation", { skip: process.platform !== "win32" }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "shiori-python-resource-"));
  try {
    const path = join(directory, "python-source.txt");
    await writeFile(path, "Python owner, Node reader");
    const python = fileURLToPath(new URL("../../../../.venv/Scripts/python.exe", import.meta.url));
    const { stdout } = await promisify(execFile)(python, ["-c", `
import json, os, pathlib, sys
path = pathlib.Path(sys.argv[1]).resolve()
info = os.stat(path)
print(json.dumps({"path": str(path), "canonical_path": str(path), "mime_type": "text/plain",
    "name": path.name, "size_bytes": info.st_size, "version": "python-stat-v1",
    "device": str(info.st_dev), "inode": str(info.st_ino), "read_limit_bytes": 32 * 1024 * 1024}))
`, path]);
    const descriptor: unknown = JSON.parse(stdout);
    assert.ok(isLocalResource(descriptor));
    const node = await stat(path, { bigint: true });
    assert.equal(BigInt(descriptor.device) & 0xffffffffn, node.dev);
    assert.equal(BigInt(descriptor.inode), node.ino);
    const { data } = await readClientResource("python-owned-ref", async () => descriptor);
    assert.equal(data.toString(), "Python owner, Node reader");
    await assert.rejects(readClientResource("python-owned-ref", async () => ({ ...descriptor,
      device: (BigInt(descriptor.device) ^ 1n).toString() })), /改变/);
    await assert.rejects(readClientResource("python-owned-ref", async () => ({ ...descriptor,
      inode: (BigInt(descriptor.inode) + 1n).toString() })), /改变/);
    let reads = 0;
    await assert.rejects(readClientResource("python-owned-ref", async () => ({ ...descriptor,
      version: ++reads === 1 ? descriptor.version : "replacement-version" })), /改变/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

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
    // POSIX keeps the entire device number; only Windows follows libuv's low 32 bits.
    const differentDevice = BigInt(value.device) ^ (process.platform === "win32" ? 1n : 1n << 32n);
    await assert.rejects(readClientResource("stable-owner-ref", async () => ({ ...value, device: differentDevice.toString() })), /改变/);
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
    assert.deepEqual(await saveClientResource("ref", resolve, async () => ({ canceled: true, filePath: "" })), { status: "cancelled" });
    assert.deepEqual(await saveClientResource("ref", resolve, async () => ({ canceled: false, filePath: destination })), { status: "saved" });
    assert.equal(await readFile(destination, "utf8"), "snapshot bytes");
    assert.equal(await readFile(source, "utf8"), "snapshot bytes");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("native copy leases begin after destination choice and end after success or write failure", async () => {
  const directory = await mkdtemp(join(tmpdir(), "shiori-borrowed-save-"));
  try {
    const source = join(directory, "source.json"), destination = join(directory, "saved.json");
    await writeFile(source, "immutable report");
    const descriptor = { ...await resource(source), name: "report.json" };
    let borrowed = 0, released = 0, chosen = false, expires = false;
    const resolve = async () => { if (expires) throw new Error("expired"); return descriptor; };
    const borrow = async () => {
      assert.equal(chosen, true);
      borrowed += 1;
      // The actual lease holds these immutable bytes even after normal
      // metadata resolution stops admitting a new reader.
      expires = true;
      return { resource: descriptor, release: async () => { released += 1; } };
    };
    await saveClientResource("report", resolve, async () => ({ canceled: true, filePath: "" }), borrow);
    assert.equal(borrowed, 0);
    assert.deepEqual(await saveClientResource("report", resolve, async () => { chosen = true; return { canceled: false, filePath: destination }; }, borrow), { status: "saved" });
    assert.equal(await readFile(destination, "utf8"), "immutable report");
    assert.equal(released, 1);
    expires = false;
    await assert.rejects(saveClientResource("report", resolve, async () => ({ canceled: false, filePath: join(directory, "missing", "file.json") }), borrow));
    assert.equal(released, 2);
    expires = false;
    chosen = true;
    const localCopy = await copyClientResourceForOpen("report", borrow, join(directory, "opened"));
    assert.equal(released, 3);
    await rm(source);
    assert.equal(await readFile(localCopy, "utf8"), "immutable report", "external app reads a current-device copy after backend release");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("large role-card bytes require the backend-issued card read allowance", async () => {
  const directory = await mkdtemp(join(tmpdir(), "shiori-large-card-"));
  try {
    const source = join(directory, "role.charx"), destination = join(directory, "saved.charx");
    await writeFile(source, "card payload");
    await truncate(source, 40 * 1024 * 1024);
    const ordinary = await resource(source);
    await assert.rejects(readClientResource("ordinary", async () => ordinary), /大小限制/);
    const card = { ...ordinary, name: "role.charx", read_limit_bytes: 50 * 1024 * 1024 };
    assert.deepEqual(await saveClientResource("card-export", async () => card, async () => ({ canceled: false, filePath: destination })), { status: "saved" });
    assert.deepEqual(await readFile(destination), await readFile(source));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("native extension completion never overwrites a target the save dialog did not confirm", async () => {
  const directory = await mkdtemp(join(tmpdir(), "shiori-save-extension-"));
  try {
    const source = join(directory, "source.charx"), selected = join(directory, "export"), destination = `${selected}.charx`;
    await writeFile(source, "snapshot bytes"); await writeFile(destination, "keep existing export");
    const value = { ...await resource(source), name: "Joye.charx" };
    await assert.rejects(saveClientResource("export-ref", async () => value, async () => ({ canceled: false, filePath: selected })), /exist|EEXIST/i);
    assert.equal(await readFile(destination, "utf8"), "keep existing export");
    assert.deepEqual(await saveClientResource("export-ref", async () => value, async () => ({ canceled: false, filePath: destination })), { status: "saved" });
    assert.equal(await readFile(destination, "utf8"), "snapshot bytes");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
