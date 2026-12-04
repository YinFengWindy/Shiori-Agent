import assert from "node:assert/strict";
import { test } from "node:test";
import { pluginEntry, pluginHarness, testCatalog } from "./pluginTestHarness";

test("same-ID candidates use exact targets and a replaced trust identity cannot be toggled", async () => {
  const a = pluginEntry(), b = pluginEntry("candidate-b");
  const { catalog, next, pending } = await pluginHarness([a, b]);
  try {
    const toggling = catalog.setEnabled(b, true), write = await next("plugins.enable");
    assert.equal(write.payload.candidate_ref, "candidate-b");
    assert.equal(catalog.operationFor(a), undefined);
    write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", generation: 2, changed: true });
    (await next("plugins.catalog")).ok({ ...testCatalog([a, { ...b, enabled: true }]), generation: 2 });
    assert.ok(await toggling);
    const refreshing = catalog.refresh();
    (await next("plugins.catalog")).ok(testCatalog([{ ...a, trust_ref: "new-content" }, b])); await refreshing;
    assert.equal(await catalog.setEnabled(a, true), null);
    assert.equal(pending.some(call => call.method === "plugins.enable"), false);
    assert.equal(catalog.findEntry("candidate-a")?.trust_ref, "new-content");
    assert.equal(catalog.findEntry("missing"), undefined);
  } finally { catalog.dispose(); }
});

test("catalog gaps do not retire an accepted toggle and acknowledged read failure stays successful", async () => {
  const entry = pluginEntry(), { catalog, services, next, pending } = await pluginHarness();
  try {
    const toggling = catalog.setEnabled(entry, true), write = await next("plugins.enable");
    services.sessions.receive({ method: "plugins.catalog.updated", connection_id: "connection", epoch: "epoch", watermark: 2,
      payload: { epoch: "epoch", generation: 1, revision: "revision-1" } });
    assert.equal(catalog.operationFor(entry)?.pending, true);
    assert.equal(catalog.operationFor(entry)?.unknown, false);
    while (pending.some(call => call.method === "plugins.catalog")) (await next("plugins.catalog")).ok(testCatalog());
    write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", generation: 2, changed: true });
    (await next("plugins.catalog")).reject(new Error("read failed"));
    assert.ok(await toggling);
    assert.equal(catalog.operationFor(entry)?.result?.changed, true);
    assert.match(catalog.getSnapshot().error, /read failed/);
    assert.equal(pending.some(call => call.method === "plugins.enable"), false);
  } finally { catalog.dispose(); }
});

test("unknown toggle recovery uses its original memo and never guesses from enabled state", async () => {
  const entry = pluginEntry(), { catalog, next, pending } = await pluginHarness();
  try {
    const toggling = catalog.setEnabled(entry, true), write = await next("plugins.enable");
    write.reject(new Error("reply lost")); await toggling;
    const reading = catalog.refresh();
    (await next("plugins.catalog")).ok(testCatalog([{ ...entry, enabled: true }])); await reading;
    assert.equal(catalog.operationFor(entry)?.unknown, true);
    assert.equal(await catalog.setEnabled(entry, true), null);
    const recovering = catalog.recover(entry), lookup = await next("plugins.operation");
    assert.equal(lookup.payload.operation_id, write.payload.operation_id);
    lookup.ok({ found: false, operation_id: write.payload.operation_id, epoch: "epoch" });
    assert.equal(await recovering, null);
    assert.equal(catalog.operationFor(entry)?.unknown, true);
    assert.equal(pending.some(call => call.method === "plugins.enable"), false);
  } finally { catalog.dispose(); }
});
