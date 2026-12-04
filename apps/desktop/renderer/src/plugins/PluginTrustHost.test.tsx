import assert from "node:assert/strict";
import { before, test } from "node:test";
import { act } from "react";
import { createPluginTrustController } from "../../../../client/src/plugins/pluginTrustController";
import { pluginEntry, pluginHarness, testCatalog } from "../../../../client/src/plugins/pluginTestHarness";
import { mountWithClientNavigation as mountTestComponent } from "../shared/testing/clientNavigation";
import { getPluginRosterSnapshot, refreshPluginEnabledState, resetPluginEnabledStateForTests } from "./pluginEnabledStateStore";
import { pluginTrustQueue } from "./pluginTrustQueue";
import { requestPluginTrust } from "./requestPluginTrust";

let PluginTrustHost: typeof import("./PluginTrustHost").PluginTrustHost;
before(async () => {
  const view = await mountTestComponent(null);
  ({ PluginTrustHost } = await import("./PluginTrustHost"));
  await view.cleanup();
});

function button(text: string) {
  const result = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((item) => item.textContent === text);
  assert.ok(result, `missing button: ${text}`);
  return result;
}
const flush = () => act(async () => { await new Promise<void>(resolve => setImmediate(resolve)); });

async function fixture({ enabled = true } = {}) {
  resetPluginEnabledStateForTests();
  let trusted = false;
  let fingerprint = "first";
  let refreshFails = false;
  const requests: Array<{ method: string; payload: Record<string, unknown> }> = [];
  const publicEntry = () => ({ ...pluginEntry("candidate-example"), name: "Example", plugin_id: "example", trust_ref: `trust-${fingerprint}`,
    enabled, trusted, can_trust: !trusted, state: trusted ? (enabled ? "ACTIVE" : "DISABLED") : "UNTRUSTED" });
  const view = await mountTestComponent(null, { windowGlobals: { miraDesktop: {
    applicationSessionId: async () => "host-trust-session",
    onEvent: () => () => undefined,
    invoke: async (request: { method: string; payload: Record<string, unknown> }) => {
      requests.push(request);
      assert.equal(request.method, "plugins.list", "native trust is submitted only through the public exact-target operation");
      if (refreshFails) throw new Error("refresh unavailable");
      return { id: "r", type: "response", method: request.method, error: null, payload: { plugins: [{
        id: "example", name: "Example", candidate_id: "workspace/example", candidate_ref: "candidate-example", trust_ref: `trust-${fingerprint}`,
        source: "workspace", directory: "workspace/example", version: "1", description: "",
        enabled, can_toggle: trusted, state: trusted ? (enabled ? "ACTIVE" : "DISABLED") : "UNTRUSTED", error: "", diagnostic: null,
        has_config_schema: false, channels: [], supports_hot_unload: true,
        can_trust: !trusted, trusted, trust_fingerprint: trusted ? null : fingerprint, content_fingerprint: fingerprint,
      }] } };
    },
  } } });
  const harness = await pluginHarness([publicEntry()]);
  const owner = createPluginTrustController(harness.services, harness.catalog);
  const result = (operationId: string) => ({ operation_id: operationId, epoch: "epoch", generation: 2, changed: true, trusted: true,
    activation: enabled ? "active" : "disabled" });
  async function publishCatalog() {
    const read = await harness.next("plugins.catalog");
    await act(async () => { read.ok(testCatalog([publicEntry()])); await new Promise<void>(resolve => setImmediate(resolve)); });
  }
  return { ...harness, view, owner, requests, result, publishCatalog,
    grant: (enable = false) => { trusted = true; if (enable) enabled = true; },
    changeContent: () => { fingerprint = "changed"; }, failRefresh: (value: boolean) => { refreshFails = value; },
    cleanup: async () => { await view.cleanup(); owner.dispose(); harness.catalog.dispose(); resetPluginEnabledStateForTests(); } };
}

test("startup asks before settings navigation; cancel stays dismissed through roster refreshes", async () => {
  const f = await fixture();
  try {
    await f.view.render(<PluginTrustHost ready owner={f.owner} />); await flush();
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog?.textContent?.includes("Example"));
    assert.ok(dialog?.textContent?.includes("workspace/example"));
    assert.ok(dialog?.querySelector('[data-testid="confirm-persona"]'));
    assert.equal(f.pending.length, 0);
    await act(async () => button("取消").click());
    await act(async () => { await refreshPluginEnabledState(); });
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.equal(f.pending.length, 0);
  } finally { await f.cleanup(); }
});

test("manual enable joins the startup queue and submits its original exact-target operation", async () => {
  const f = await fixture({ enabled: false });
  try {
    await f.view.render(<PluginTrustHost ready owner={f.owner} />); await flush();
    assert.equal(document.querySelector('[role="dialog"]'), null);
    await act(async () => { await requestPluginTrust(f.catalog.getSnapshot().catalog!.plugins[0], true); });
    const originalId = pluginTrustQueue.getSnapshot().request!.operationId;
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 1);
    await act(async () => button("信任并启用").click());
    const request = await f.next("plugins.trust.confirm");
    assert.equal(request.payload.operation_id, originalId);
    assert.equal(request.payload.enable, true);
    assert.equal(request.payload.candidate_ref, "candidate-example");
    assert.equal(request.payload.trust_ref, "trust-first");
    await act(async () => { f.grant(true); request.ok(f.result(originalId)); }); await f.publishCatalog();
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.equal(getPluginRosterSnapshot()![0].state, "ACTIVE");
  } finally { await f.cleanup(); }
});

test("a lost response stays unknown despite a trusted roster and recovers only the original receipt", async () => {
  const f = await fixture();
  try {
    await f.view.render(<PluginTrustHost ready owner={f.owner} />); await flush();
    await act(async () => button("确认信任").click());
    const write = await f.next("plugins.trust.confirm"), originalId = String(write.payload.operation_id);
    await act(async () => { write.reject(new Error("confirmation response lost")); }); await flush();
    f.grant();
    await act(async () => { await refreshPluginEnabledState(); });
    assert.ok(document.querySelector('[role="dialog"]'));
    assert.equal(pluginTrustQueue.getSnapshot().request?.operationId, originalId);
    assert.equal(button("确认信任").disabled, true);
    await act(async () => button("查询原操作").click());
    const query = await f.next("plugins.operation");
    assert.deepEqual(query.payload, { operation_id: originalId, expected_epoch: "epoch" });
    await act(async () => { query.ok({ found: true, operation_id: originalId, epoch: "epoch", result: f.result(originalId) }); });
    await f.publishCatalog();
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.equal(f.pending.length, 0);
  } finally { await f.cleanup(); }
});

test("a saved trust result with failed native readback retries only the private roster", async () => {
  const f = await fixture();
  try {
    await f.view.render(<PluginTrustHost ready owner={f.owner} />); await flush();
    f.failRefresh(true);
    await act(async () => button("确认信任").click());
    const write = await f.next("plugins.trust.confirm");
    await act(async () => { f.grant(); write.ok(f.result(String(write.payload.operation_id))); }); await f.publishCatalog();
    assert.ok(document.querySelector('[role="dialog"]')?.textContent?.includes("信任已保存"));
    assert.equal(button("确认信任").disabled, true);
    f.failRefresh(false);
    await act(async () => button("刷新插件状态").click()); await flush();
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.equal(f.pending.length, 0, "saved success requires neither resubmission nor a receipt query");
  } finally { await f.cleanup(); }
});

test("a private content change disables confirmation before the public catalog catches up", async () => {
  const f = await fixture();
  try {
    await f.view.render(<PluginTrustHost ready owner={f.owner} />); await flush();
    f.changeContent();
    await act(async () => { await refreshPluginEnabledState(); });
    assert.equal(button("确认信任").disabled, true);
    assert.equal(f.pending.length, 0);
    await act(async () => button("取消").click());
    await act(async () => { void f.catalog.refresh(); }); await f.publishCatalog();
    assert.equal(button("确认信任").disabled, false);
    await act(async () => button("确认信任").click());
    const request = await f.next("plugins.trust.confirm");
    assert.equal(request.payload.trust_ref, "trust-changed");
    await act(async () => { request.reject(new Error("fixture close")); }); await flush();
  } finally { await f.cleanup(); }
});
