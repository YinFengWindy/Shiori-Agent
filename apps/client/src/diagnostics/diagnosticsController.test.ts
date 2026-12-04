import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientDiagnosticExport, ClientResourceSaveResult } from "../api/responses.generated";
import { createInstanceController } from "../instance/instanceController";
import { deferred, roleHarness, testHost, testResource } from "../roles/roleTestHarness";
import { createDiagnosticsController } from "./diagnosticsController";

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const report = (): ClientDiagnosticExport => ({ export_id: "report", epoch: "epoch", created_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 1800000).toISOString(), truncated: false, host_status: "omitted",
  resource: { ...testResource("report-resource"), name: "diagnostics.json", mime_type: "application/json", kind: "file" } });
async function setup(host = testHost()) {
  const harness = roleHarness();
  harness.services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  const instance = createInstanceController(harness.services);
  instance.connect(true);
  (await harness.next("instance.info")).ok({ instance_id: "instance", epoch: "epoch", generation: 1, client_api_version: 7,
    backend: { version: null, build_id: null }, connection: { authority: "paired_owner", device_id: "phone" }, host: null });
  await tick();
  const owner = createDiagnosticsController(harness.services, host, instance);
  return { ...harness, owner, instance };
}

test("failed device saving reuses the immutable report and release waits for the actual copy", async () => {
  const saved: string[] = [], copying = deferred<ClientResourceSaveResult>();
  const { owner, instance, next, pending } = await setup(testHost({ saveResource: async ref => {
    saved.push(ref);
    if (saved.length === 1) throw new Error("device save failed");
    return copying.promise;
  } }));
  try {
    const collecting = owner.collect(false), collect = await next("diagnostics.export");
    collect.ok(report()); assert.equal(await collecting, true);
    assert.equal(await owner.save(), false);
    assert.equal(owner.getSnapshot().report?.export_id, "report");
    const saving = owner.save();
    assert.equal(await owner.release(), false);
    assert.equal(pending.some(call => call.method === "diagnostics.release" || call.method === "diagnostics.export"), false);
    copying.resolve({ status: "download-requested" });
    assert.equal(await saving, true);
    assert.deepEqual(saved, ["report-resource", "report-resource"]);
    assert.equal(owner.getSnapshot().saveResult?.status, "download-requested");
    const releasing = owner.release();
    (await next("diagnostics.release")).ok({ released: true });
    assert.equal(await releasing, true);
    assert.equal(owner.getSnapshot().report, null);
  } finally { owner.dispose(); instance.dispose(); }
});

test("lost collection acknowledgement queries only the original report operation", async () => {
  const { owner, instance, next, pending } = await setup();
  try {
    const collecting = owner.collect(), collect = await next("diagnostics.export");
    collect.reject(new Error("lost acknowledgement")); assert.equal(await collecting, false);
    assert.equal(owner.getSnapshot().unknown, true);
    assert.equal(await owner.collect(), false);
    let recovering = owner.recover(), lookup = await next("diagnostics.operation");
    assert.deepEqual(lookup.payload, { operation_id: collect.payload.operation_id, expected_epoch: "epoch" });
    lookup.ok({ found: false, operation_id: collect.payload.operation_id, epoch: "epoch" });
    assert.equal(await recovering, false);
    recovering = owner.recover(); lookup = await next("diagnostics.operation");
    lookup.ok({ found: true, operation_id: collect.payload.operation_id, epoch: "epoch", result: report() });
    assert.equal(await recovering, true);
    assert.equal(owner.getSnapshot().report?.resource.id, "report-resource");
    assert.equal(pending.some(call => call.method === "diagnostics.export"), false);
    const releasing = owner.release(); (await next("diagnostics.release")).ok({ released: true }); await releasing;
  } finally { owner.dispose(); instance.dispose(); }
});

test("disposing during collection releases its late report while revoke fences an in-flight device result", async () => {
  const first = await setup();
  const collecting = first.owner.collect(false), collect = await first.next("diagnostics.export");
  first.owner.dispose(); collect.ok(report());
  const cleanup = await first.next("diagnostics.release");
  assert.deepEqual(cleanup.payload, { export_id: "report", expected_epoch: "epoch" });
  cleanup.ok({ released: true }); assert.equal(await collecting, false); first.instance.dispose();
  const copying = deferred<ClientResourceSaveResult>();
  const second = await setup(testHost({ saveResource: () => copying.promise }));
  try {
    const creating = second.owner.collect(); (await second.next("diagnostics.export")).ok(report()); await creating;
    const saving = second.owner.save(); second.services.sessions.revoke();
    copying.resolve({ status: "saved" }); assert.equal(await saving, false);
    assert.equal(second.owner.getSnapshot().report, null);
    assert.equal(second.owner.getSnapshot().saveResult, null);
    assert.equal(second.pending.some(call => call.method === "diagnostics.release"), false);
  } finally { second.owner.dispose(); second.instance.dispose(); }
});

test("an explicitly abandoned missing report permits a distinct new collection without replaying the unknown export", async () => {
  const { owner, instance, next } = await setup();
  try {
    const first = owner.collect(), exportRequest = await next("diagnostics.export");
    exportRequest.reject(new Error("collection failed before acknowledgement")); await first;
    const recovering = owner.recover(), lookup = await next("diagnostics.operation");
    lookup.ok({ found: false, operation_id: exportRequest.payload.operation_id, epoch: "epoch" });
    assert.equal(await recovering, false);
    assert.equal(await owner.collect(), false);
    assert.equal(await owner.collectNewAfterUnknown("another-operation"), false);
    const fresh = owner.collectNewAfterUnknown(String(exportRequest.payload.operation_id)), request = await next("diagnostics.export");
    assert.notEqual(request.payload.operation_id, exportRequest.payload.operation_id);
    assert.equal(request.payload.expected_epoch, "epoch");
    assert.equal(await owner.collectNewAfterUnknown(String(exportRequest.payload.operation_id)), false);
    request.ok(report()); assert.equal(await fresh, true);
    const releasing = owner.release(); (await next("diagnostics.release")).ok({ released: true }); await releasing;
  } finally { owner.dispose(); instance.dispose(); }
});
