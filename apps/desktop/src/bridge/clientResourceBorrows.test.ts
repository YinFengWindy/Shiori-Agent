import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { DesktopBridgeClient } from "./bridgeClient.js";
import { CLIENT_API_VERSION } from "./clientProtocol.generated.js";
import { DesktopClientResourceBorrows } from "./clientResourceBorrows.js";
import { saveClientResource } from "../assets/clientResourceIO.js";

function fixture() {
  let epoch = "original-epoch", connected = true, failBorrow = false, failRelease = false;
  const events = new EventEmitter(), calls: Array<{ method: string; payload: Record<string, unknown> }> = [], failures: unknown[] = [];
  const transport: Pick<DesktopBridgeClient, "invoke" | "getConnectionIdentity"> = {
    getConnectionIdentity: () => connected ? { epoch, connection_id: "connection", client_api_version: CLIENT_API_VERSION } : null,
    invoke: async request => {
      calls.push(request);
      if (request.method === "resources.borrowLocal") {
        if (failBorrow) throw new Error("borrow ACK lost");
        return { id: "borrow", type: "response", method: request.method, error: null, payload: { lease_id: request.payload.lease_id, resource: {
          path: "local-only", canonical_path: "local-only", mime_type: "text/plain", name: "report.txt", size_bytes: 1,
          version: "v1", device: "1", inode: "2", read_limit_bytes: 1,
        } } };
      }
      assert.equal(request.method, "resources.releaseLocal");
      if (failRelease) throw new Error("release ACK lost");
      return { id: "release", type: "response", method: request.method, error: null, payload: { released: true } };
    },
  };
  const bridge = Object.assign(events, transport);
  const owner = new DesktopClientResourceBorrows(bridge, error => failures.push(error));
  return { owner, bridge, events, calls, failures, connect: (value: boolean) => { connected = value; }, epoch: (value: string) => { epoch = value; },
    failBorrow: (value: boolean) => { failBorrow = value; }, failRelease: (value: boolean) => { failRelease = value; } };
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

test("an unknown borrow ACK is retired with its original main-generated identity after reconnect, never reacquired", async () => {
  const f = fixture(); f.failBorrow(true); f.failRelease(true);
  await assert.rejects(f.owner.borrow("signed-resource"), /borrow ACK lost/);
  const acquisition = f.calls[0];
  assert.match(String(acquisition.payload.lease_id), /^[1-9][0-9]*:[0-9a-f-]{36}$/);
  assert.equal(f.calls[1].payload.lease_id, acquisition.payload.lease_id);
  assert.equal(f.failures.length, 1);
  f.failRelease(false);
  f.events.emit("event", { method: "bridge.ready" }); await tick();
  assert.equal(f.calls.length, 3);
  assert.deepEqual(f.calls[2], f.calls[1]);
  await f.owner.reconcile();
  assert.equal(f.calls.length, 3);
  assert.equal(f.calls.filter(call => call.method === "resources.borrowLocal").length, 1);
});

test("copy ownership blocks release until finally and failed cleanup cannot turn an actual saved file into failure", async () => {
  const directory = await mkdtemp(join(tmpdir(), "shiori-resource-copy-"));
  try {
    const source = join(directory, "source.txt"), destination = join(directory, "saved.txt");
    await writeFile(source, "report"); const info = await stat(source, { bigint: true });
    const resource = { path: source, canonical_path: await realpath(source), mime_type: "text/plain", name: "report.txt", size_bytes: 6,
      version: "version", device: info.dev.toString(), inode: info.ino.toString(), read_limit_bytes: 64 };
    const f = fixture(), originalInvoke = f.bridge.invoke;
    f.bridge.invoke = async request => {
      const result = await originalInvoke(request);
      if (request.method === "resources.borrowLocal") return { ...result, payload: { lease_id: request.payload.lease_id, resource } };
      return result;
    };
    f.failRelease(true);
    const lease = await f.owner.borrow("signed-resource");
    f.events.emit("event", { method: "bridge.ready" }); await tick();
    assert.equal(f.calls.length, 1, "ready cannot retire an active copy");
    const saved = await saveClientResource("signed-resource", async () => resource,
      async () => ({ canceled: false, filePath: destination }), async () => lease);
    assert.equal(saved.status, "saved"); assert.equal(await readFile(destination, "utf8"), "report");
    assert.equal(f.failures.length, 1);
    f.failRelease(false); f.events.emit("event", { method: "bridge.ready" }); await tick();
    await lease.release();
    assert.equal(f.calls.length, 3, "idempotent finished release performs no further RPC");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("unreleased capacity is bounded and a new backend discards old cleanup without sending its lease to the new epoch", async () => {
  const f = fixture(); f.failRelease(true);
  const first = await f.owner.borrow("first"); await first.release();
  for (let index = 1; index < 64; index++) await f.owner.borrow(`resource-${index}`);
  await assert.rejects(f.owner.borrow("overflow"), /等待清理/);
  const previousId = String(f.calls[0].payload.lease_id);
  f.epoch("new-epoch"); f.events.emit("event", { method: "bridge.ready" }); await tick();
  const current = await f.owner.borrow("new-resource");
  assert.equal(f.calls.at(-1)?.payload.expected_epoch, "new-epoch");
  assert.ok(Number(String(f.calls.at(-1)?.payload.lease_id).split(":")[0]) > Number(previousId.split(":")[0]));
  f.failRelease(false); await current.release();
  assert.equal(f.calls.filter(call => call.method === "resources.releaseLocal" && call.payload.expected_epoch === "original-epoch").length, 1);
});
