import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientHostStatus, ClientInstanceInfo } from "../api/responses.generated";
import { roleHarness } from "../roles/roleTestHarness";
import { createInstanceController } from "./instanceController";

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const info = (epoch = "epoch", hostEpoch = "main-1"): ClientInstanceInfo => ({
  instance_id: "instance", epoch, generation: 1, client_api_version: 7,
  backend: { version: null, build_id: null }, connection: { authority: "paired_owner", device_id: "phone" },
  host: { host_ref: `host-${hostEpoch}`, host_epoch: hostEpoch, platform: "win32", version: "1.0.0", available: true,
    capabilities: ["backend.restart", "application.relaunch", "update.check", "update.install", "diagnostics.collect"] },
});
const hostStatus = (hostEpoch = "main-1", revision = 8): ClientHostStatus => ({
  available: true, host_ref: `host-${hostEpoch}`, host_epoch: hostEpoch,
  update: { host_epoch: hostEpoch, revision, current_version: "1.0.0", latest_version: "1.1.0",
    phase: "downloaded", progress: 100, error_code: null, error_phase: null },
});
const confirmation = { confirmation_ref: "confirmation", activity_revision: "activity-1", activity: {
  revision: "activity-1", items: [{ kind: "turn", identity: "turn", role_id: "joye", state: "running", count: 1 }],
}, graceful_stop_ms: 5000, forced_stop_ms: 2000 };

async function setup() {
  const harness = roleHarness();
  harness.services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  const owner = createInstanceController(harness.services);
  owner.connect(true);
  (await harness.next("instance.info")).ok(info());
  (await harness.next("instance.host.status")).ok(hostStatus()); await tick();
  return { ...harness, owner };
}

test("instance reads accept a lower updater revision only when its actual main epoch changed", async () => {
  const { owner, next, services } = await setup();
  try {
    const stale = owner.refreshHost();
    (await next("instance.host.status")).ok(hostStatus("main-1", 7));
    await stale;
    assert.equal(owner.getSnapshot().host?.update?.revision, 8);
    assert.equal(owner.getSnapshot().hostLoading, false);

    const old = owner.refreshHost(), oldRead = await next("instance.host.status");
    const fresh = owner.refresh();
    (await next("instance.info")).ok(info("epoch", "main-2"));
    (await next("instance.host.status")).ok(hostStatus("main-2", 1));
    assert.equal(await fresh, true);
    oldRead.ok(hostStatus("main-1", 100));
    assert.equal(await old, false);
    assert.equal(owner.getSnapshot().host?.host_epoch, "main-2");
    assert.equal(owner.getSnapshot().host?.update?.revision, 1);
    services.sessions.revoke();
    assert.equal(owner.getSnapshot().info, null);
    assert.equal(owner.getSnapshot().host, null);
  } finally { owner.dispose(); }
});

test("prepared install keeps the exact version and original approval through same-connection reconciliation", async () => {
  const { owner, services, next, pending } = await setup();
  try {
    const preparing = owner.actions.prepare("update.install", "1.1.0");
    const prepared = await next("instance.host.prepare"); prepared.ok(confirmation);
    assert.equal(await preparing, true);
    assert.equal(await owner.actions.confirm(), false);
    owner.actions.approve(true);
    const saving = owner.actions.confirm(), install = await next("instance.host.update.install");
    services.sessions.receive({ method: "runtime.applied", connection_id: "connection", epoch: "epoch", watermark: 2,
      payload: { epoch: "epoch", generation: 2, changed: true } });
    while (pending.some(call => call.method === "instance.info")) (await next("instance.info")).ok({ ...info(), generation: 2 });
    while (pending.some(call => call.method === "instance.host.status")) (await next("instance.host.status")).ok(hostStatus());
    assert.equal(owner.actions.getSnapshot().operation?.pending, true);
    assert.equal(install.payload.operation_id, prepared.payload.operation_id);
    assert.equal(install.payload.expected_version, "1.1.0");
    assert.equal(install.payload.confirmation_ref, "confirmation");
    assert.equal(install.payload.activity_revision, "activity-1");
    assert.equal(install.payload.approval, "current_and_handoff");
    install.ok({ operation_id: install.payload.operation_id, outcome: "handed_off" });
    assert.equal(await saving, true);
    assert.equal(owner.actions.getSnapshot().notice, "Windows Shiori 已接手操作");
    assert.equal(pending.some(call => call.method === "instance.host.update.install"), false);
  } finally { owner.dispose(); }
});

test("main operation recovery crosses backend restart without replay or changing the original host epoch", async () => {
  const { owner, services, next, pending } = await setup();
  try {
    const preparing = owner.actions.prepare("backend.restart");
    (await next("instance.host.prepare")).ok(confirmation); await preparing;
    owner.actions.approve(true);
    const restarting = owner.actions.confirm(), restart = await next("instance.host.backend.restart");
    services.sessions.disconnect(); restart.reject(new Error("handoff lost")); await restarting;
    assert.equal(owner.actions.getSnapshot().operation?.outcome, "unknown");
    services.sessions.resetConnection({ connectionId: "next", epoch: "epoch-2" });
    (await next("instance.info")).ok(info("epoch-2"));
    (await next("instance.host.status")).ok(hostStatus()); await tick();
    assert.equal(await owner.actions.prepare("backend.restart"), false);
    const recovering = owner.actions.recover(), lookup = await next("instance.host.operation");
    assert.deepEqual(lookup.payload, { operation_id: restart.payload.operation_id, host_ref: "host-main-1", expected_host_epoch: "main-1" });
    lookup.ok({ operation_id: restart.payload.operation_id, outcome: "handed_off" });
    (await next("instance.info")).ok(info("epoch-2"));
    (await next("instance.host.status")).ok(hostStatus());
    assert.equal(await recovering, true);
    assert.equal(pending.some(call => call.method === "instance.host.backend.restart"), false);
  } finally { owner.dispose(); }
});

test("unknown main operations cannot be recovered from another Windows application lifetime", async () => {
  const { owner, next, pending } = await setup();
  try {
    const checking = owner.actions.checkUpdates();
    (await next("instance.host.update.check")).reject(new Error("lost result"));
    assert.equal(await checking, false);
    const refreshing = owner.refresh();
    (await next("instance.info")).ok(info("epoch", "main-2"));
    (await next("instance.host.status")).ok(hostStatus("main-2", 1)); await refreshing;
    assert.equal(await owner.actions.recover(), false);
    assert.match(owner.actions.getSnapshot().error, /原操作结果不可查询/);
    assert.equal(pending.some(call => call.method === "instance.host.operation" || call.method === "instance.host.update.check"), false);
    assert.equal(owner.actions.getSnapshot().operation?.outcome, "unknown");
    const checkingNewHost = owner.actions.checkUpdates(), freshCheck = await next("instance.host.update.check");
    assert.equal(freshCheck.payload.expected_host_epoch, "main-2");
    freshCheck.ok(hostStatus("main-2", 2));
    assert.equal(await checkingNewHost, true);
  } finally { owner.dispose(); }
});

test("resync releases an invalidated host read even if the replacement instance read fails", async () => {
  const { owner, next, services } = await setup();
  try {
    const stale = owner.refreshHost(), status = await next("instance.host.status");
    services.sessions.receive({ method: "runtime.applied", connection_id: "connection", epoch: "epoch", watermark: 2,
      payload: { epoch: "epoch", generation: 2, changed: true } });
    (await next("instance.info")).reject(new Error("timeout"));
    status.ok(hostStatus());
    assert.equal(await stale, false);
    assert.equal(owner.getSnapshot().hostLoading, false);
    const retry = owner.refreshHost();
    (await next("instance.host.status")).ok(hostStatus());
    assert.equal(await retry, true);
  } finally { owner.dispose(); }
});
