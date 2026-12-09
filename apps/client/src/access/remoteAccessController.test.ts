import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientRemoteStatus } from "../api/responses.generated";
import { createClientLeaveGuard } from "../navigation/clientLeaveGuard";
import { roleHarness } from "../roles/roleTestHarness";
import { createRemoteAccessController } from "./remoteAccessController";

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const status = (): ClientRemoteStatus => ({
  epoch: "epoch", revision: "revision-1", instance_id: "instance", enabled: true,
  public_origin: "https://example.invalid", port: 18765, local_url: "http://127.0.0.1:18765",
  listener_state: "listening", error: null, current_device_id: "phone", devices: [{
    id: "phone", name: "Android", platform: "android", created_at: "", last_seen_at: "", expires_at: "", online: true,
  }],
});
async function setup() {
  const harness = roleHarness();
  harness.services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  const owner = createRemoteAccessController(harness.services);
  owner.setVisible(true);
  owner.connect(true);
  (await harness.next("remote.status")).ok(status());
  await tick();
  return { ...harness, owner };
}

test("invalid port text stays root-owned across navigation and requires explicit discard", async () => {
  const { owner, pending } = await setup();
  try {
    owner.updateDraft({ port: "18." });
    assert.equal(await owner.save(), false);
    assert.match(owner.getSnapshot().error, /整数/);
    owner.setVisible(false);
    assert.equal(owner.getSnapshot().draft?.port, "18.");
    const guard = createClientLeaveGuard(() => ({ lifetime: "scope", editorSources: [owner.editorSource] }));
    let committed = false;
    const leaving = guard.request({ retainedEditors: [], commit() { committed = true; } });
    assert.equal(committed, false);
    assert.equal(await guard.confirmLeave(), true);
    assert.equal(await leaving, true);
    assert.equal(owner.getSnapshot().draft?.port, "18765");
    assert.equal(pending.some(call => call.method === "remote.configure"), false);
  } finally { owner.dispose(); }
});

test("disable confirms only the saved listener while preserving invalid address drafts", async () => {
  const { owner, next } = await setup();
  try {
    owner.updateDraft({ origin: "invalid draft", port: "18." });
    assert.equal(await owner.setEnabled(false), false);
    assert.equal(owner.getSnapshot().confirmation?.intent.kind, "configure");
    owner.dismissConfirmation();
    assert.equal(owner.getSnapshot().draft?.enabled, true);
    await owner.setEnabled(false);
    const disabling = owner.confirm(), write = await next("remote.configure");
    assert.deepEqual(write.payload.patch, { enabled: false });
    write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", revision: "revision-2", applied: true, listener_state: "disabled" });
    (await next("remote.status")).ok({ ...status(), enabled: false, listener_state: "disabled", revision: "revision-2" });
    assert.equal(await disabling, true);
    assert.deepEqual(owner.getSnapshot().draft, { enabled: false, origin: "invalid draft", port: "18." });
    assert.equal(owner.editorSource.getSnapshot()[0].dirty, true);
  } finally { owner.dispose(); }
});

test("gap reconciliation keeps accepted configuration and later input; read failure does not resubmit", async () => {
  const { owner, services, next, pending } = await setup();
  try {
    owner.updateDraft({ port: "18766" });
    const saving = owner.save(), write = await next("remote.configure");
    services.sessions.receive({ method: "remote.updated", connection_id: "connection", epoch: "epoch", watermark: 2,
      payload: { epoch: "epoch", revision: "revision-1", reason: "listener" } });
    assert.equal(owner.getSnapshot().operation?.pending, true);
    assert.equal(owner.getSnapshot().operation?.unknown, false);
    owner.updateDraft({ port: "18767" });
    while (pending.some(call => call.method === "remote.status")) (await next("remote.status")).ok(status());
    write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", revision: "revision-2", applied: true, listener_state: "starting" });
    (await next("remote.status")).reject(new Error("read failed"));
    assert.equal(await saving, true);
    assert.equal(owner.getSnapshot().operation?.applied?.applied, true);
    assert.equal(owner.getSnapshot().draft?.port, "18767");
    assert.equal(owner.getSnapshot().needsReadback, true);
    assert.equal(await owner.save(), false);
    const reading = owner.refresh();
    (await next("remote.status")).ok({ ...status(), port: 18766, revision: "revision-2" });
    assert.equal(await reading, true);
    assert.equal(owner.getSnapshot().draft?.port, "18767");
    assert.equal(owner.getSnapshot().needsReadback, false);
    assert.equal(pending.some(call => call.method === "remote.configure"), false);
  } finally { owner.dispose(); }
});

test("disconnect retains one original access operation for lookup after local draft discard", async () => {
  const { owner, services, next, pending } = await setup();
  try {
    owner.updateDraft({ port: "18766" });
    const saving = owner.save(), write = await next("remote.configure");
    services.sessions.disconnect();
    write.reject(new Error("lost acknowledgement"));
    assert.equal(await saving, false);
    assert.equal(owner.getSnapshot().operation?.unknown, true);
    owner.editorSource.getSnapshot()[0].discard();
    owner.setVisible(false);
    services.sessions.resetConnection({ connectionId: "reconnected", epoch: "epoch" });
    (await next("remote.status")).ok({ ...status(), port: 18766, revision: "revision-2" });
    await tick();
    assert.equal(await owner.save(), false);
    const recovering = owner.recover(), lookup = await next("remote.operation");
    assert.deepEqual(lookup.payload, { operation_id: write.payload.operation_id, expected_epoch: "epoch" });
    lookup.ok({ found: true, operation_id: write.payload.operation_id, epoch: "epoch", result: {
      operation_id: write.payload.operation_id, epoch: "epoch", revision: "revision-2", applied: true, listener_state: "listening",
    } });
    (await next("remote.status")).ok({ ...status(), port: 18766, revision: "revision-2" });
    assert.equal(await recovering, true);
    assert.equal(owner.getSnapshot().operation?.unknown, false);
    assert.equal(pending.some(call => call.method === "remote.configure"), false);
  } finally { owner.dispose(); }
});

test("pairing replies are fenced by visibility, event gaps and a competing ticket", async () => {
  const { owner, services, next } = await setup();
  const ticket = (id: string) => ({ pairing_id: id, pairing_url: "https://example.invalid/#SYNTHETIC_SECRET", qr_data_url: "data:image/png;base64,SYNTHETIC", expires_at: new Date(Date.now() + 300000).toISOString() });
  try {
    let creating = owner.createPairing(), call = await next("remote.pairing.create");
    owner.setVisible(false);
    call.ok(ticket("closed"));
    assert.equal(await creating, false);
    assert.equal(owner.getSnapshot().pairing, null);
    owner.setVisible(true);
    (await next("remote.status")).ok(status()); await tick();
    creating = owner.createPairing(); call = await next("remote.pairing.create");
    services.sessions.receive({ method: "remote.pairing.updated", connection_id: "connection", epoch: "epoch", watermark: 2,
      payload: { pairing_id: "old", status: "consumed", expires_at: ticket("old").expires_at } });
    (await next("remote.status")).ok(status());
    call.ok(ticket("gapped"));
    assert.equal(await creating, false);
    creating = owner.createPairing(); call = await next("remote.pairing.create");
    services.sessions.receive({ method: "remote.pairing.updated", connection_id: "connection", epoch: "epoch", watermark: 3,
      payload: { pairing_id: "competing", status: "created", expires_at: ticket("competing").expires_at } });
    call.ok(ticket("replaced"));
    assert.equal(await creating, false);
    assert.equal(owner.getSnapshot().pairing, null);
    creating = owner.createPairing(); call = await next("remote.pairing.create");
    services.sessions.receive({ method: "remote.pairing.updated", connection_id: "connection", epoch: "epoch", watermark: 4,
      payload: { pairing_id: "own", status: "created", expires_at: ticket("own").expires_at } });
    call.ok(ticket("own"));
    assert.equal(await creating, true);
    assert.equal(owner.getSnapshot().pairing?.pairing_id, "own");
    services.sessions.revoke();
    assert.equal(owner.getSnapshot().pairing, null);
  } finally { owner.dispose(); }
});
