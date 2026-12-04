import assert from "node:assert/strict";
import { test } from "node:test";
import { createPluginTrustController } from "./pluginTrustController";
import { pluginEntry, pluginHarness, testCatalog } from "./pluginTestHarness";

test("native queue operation identity and exact trust content survive background catalog refresh", async () => {
  const { catalog, services, next } = await pluginHarness();
  const trust = createPluginTrustController(services, catalog);
  try {
    trust.open({ candidateRef: "candidate-a", trustRef: "trust-candidate-a" }, true, "native-original-operation");
    const confirming = trust.confirm(), write = await next("plugins.trust.confirm");
    assert.equal(write.payload.operation_id, "native-original-operation");
    assert.equal(write.payload.trust_ref, "trust-candidate-a");
    assert.equal(write.payload.enable, true);
    const refreshing = catalog.refresh();
    (await next("plugins.catalog")).ok(testCatalog([{ ...pluginEntry(), trusted: true, can_trust: false }])); await refreshing;
    assert.equal(trust.getSnapshot().operation?.pending, true);
    write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", generation: 2, changed: true, trusted: true, activation: "failed" });
    (await next("plugins.catalog")).reject(new Error("read failed"));
    assert.equal((await confirming)?.trusted, true);
    assert.equal(trust.getSnapshot().notice, "信任已保存，插件未能启动");
    assert.equal(trust.getSnapshot().operation?.unknown, false);
  } finally { trust.dispose(); catalog.dispose(); }
});

test("closing and reopening an unknown trust decision preserves the original operation without replay", async () => {
  const { catalog, services, next, pending } = await pluginHarness();
  const trust = createPluginTrustController(services, catalog);
  try {
    const target = { candidateRef: "candidate-a", trustRef: "trust-candidate-a" };
    trust.open(target, false, "original");
    const confirming = trust.confirm();
    (await next("plugins.trust.confirm")).reject(new Error("lost acknowledgement")); await confirming;
    trust.dismiss(); trust.open(target, true, "new-queue-request");
    assert.equal(trust.getSnapshot().operation?.id, "original");
    assert.equal(await trust.confirm(), null);
    const recovering = trust.recover(), lookup = await next("plugins.operation");
    assert.deepEqual(lookup.payload, { operation_id: "original", expected_epoch: "epoch" });
    lookup.ok({ found: true, operation_id: "original", epoch: "epoch", result: {
      operation_id: "original", epoch: "epoch", generation: 2, changed: true, trusted: true, activation: "disabled",
    } });
    (await next("plugins.catalog")).ok(testCatalog([{ ...pluginEntry(), trusted: true, can_trust: false }]));
    assert.equal((await recovering)?.trusted, true);
    assert.equal(pending.some(call => call.method === "plugins.trust.confirm"), false);
  } finally { trust.dispose(); catalog.dispose(); }
});

test("replaced same-ID content cannot inherit the shown trust decision and revoke fences late success", async () => {
  const { catalog, services, next, pending } = await pluginHarness();
  const trust = createPluginTrustController(services, catalog);
  try {
    trust.open({ candidateRef: "candidate-a", trustRef: "trust-candidate-a" });
    const refreshing = catalog.refresh();
    (await next("plugins.catalog")).ok(testCatalog([{ ...pluginEntry(), trust_ref: "new-bytes" }])); await refreshing;
    assert.equal(trust.getSnapshot().selection?.stale, true);
    assert.equal(await trust.confirm(), null);
    assert.equal(pending.some(call => call.method === "plugins.trust.confirm"), false);
    trust.dismiss(); trust.open({ candidateRef: "candidate-a", trustRef: "new-bytes" });
    const confirming = trust.confirm(), write = await next("plugins.trust.confirm");
    services.sessions.revoke();
    write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", generation: 2, changed: true, trusted: true, activation: "active" });
    assert.equal(await confirming, null);
    assert.equal(trust.getSnapshot().selection, null);
    assert.equal(trust.getSnapshot().operation, null);
  } finally { trust.dispose(); catalog.dispose(); }
});
