import assert from "node:assert/strict";
import { before, test } from "node:test";
import { act } from "react";
import { autosaveDebounceMs } from "@yinfengwindy/shiori-sdk/host-internal";
import { changeInputValue, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { ClientPluginConfigSnapshot } from "../../../../client/src/api/responses.generated";
import { pluginEntry, pluginHarness } from "../../../../client/src/plugins/pluginTestHarness";
import { createPluginConfigController } from "../../../../client/src/plugins/pluginConfigController";
import { createPluginTrustController } from "../../../../client/src/plugins/pluginTrustController";
import { createPluginPackageController } from "../../../../client/src/plugins/pluginPackageController";
import { testHost } from "../../../../client/src/roles/roleTestHarness";
import { DesktopPluginManagementProvider } from "./DesktopPluginManagementContext";
import { prepareNativePluginConfig } from "./prepareNativePluginConfig";
import { refreshPluginEnabledState, resetPluginEnabledStateForTests } from "./pluginEnabledStateStore";
import { pluginUiRegistry } from "./pluginUiRegistry";
import { createPluginSchemaSettingsSection } from "./pluginSchemaSettingsSectionFactory";

let PluginSchemaSettingsSection: typeof import("./PluginSchemaSettingsSection").PluginSchemaSettingsSection;
before(async () => {
  const view = await mountTestComponent(null);
  ({ PluginSchemaSettingsSection } = await import("./PluginSchemaSettingsSection"));
  await view.cleanup();
});
const snapshot: ClientPluginConfigSnapshot = { epoch: "epoch", generation: 1, candidate_ref: "candidate-a", plugin_id: "demo",
  schema_revision: "schema", config_revision: "config", status: "editable", reason: "",
  schema: { type: "object", properties: { app_id: { type: "string", title: "App ID" } } }, values: { app_id: "old" }, protected_fields: [], atomic_fields: [] };

async function fixture() {
  resetPluginEnabledStateForTests();
  const records = [{ id: "demo", name: "Demo", candidate_id: "workspace/demo", candidate_ref: "candidate-a", trust_ref: "trust-candidate-a",
    source: "workspace", directory: "workspace/demo", enabled: true, state: "ACTIVE", version: "1", description: "", error: "", diagnostic: null,
    has_config_schema: true, channels: [], can_trust: false, trusted: true, trust_fingerprint: null, content_fingerprint: "fingerprint" }];
  const view = await mountTestComponent(null, { windowGlobals: { miraDesktop: { invoke: async ({ method }: { method: string }) => {
    assert.equal(method, "plugins.list", "a native schema view must never read or write raw private config");
    return { id: "private", type: "response", method, payload: { plugins: records }, error: null };
  } } } });
  const harness = await pluginHarness([{ ...pluginEntry(), plugin_id: "demo" }, { ...pluginEntry("other-candidate"), plugin_id: "demo" }]);
  const config = createPluginConfigController(harness.services, harness.catalog), trust = createPluginTrustController(harness.services, harness.catalog);
  const packages = createPluginPackageController(harness.services, testHost(), harness.catalog);
  await refreshPluginEnabledState();
  return { ...harness, config, view, records,
    render: (target: Parameters<typeof config.openTarget>[0] | null, pluginId = "demo") => view.render(
      <DesktopPluginManagementProvider owners={{ catalog: harness.catalog, trust, packages, config, configTarget: target, selectedEntryRef: null, selectEntry: async () => { throw new Error("unused"); }, openConfig: async () => { throw new Error("unused"); } }}>
        <PluginSchemaSettingsSection pluginId={pluginId} />
      </DesktopPluginManagementProvider>),
    cleanup: async () => { await view.cleanup(); config.dispose(); trust.dispose(); packages.dispose(); harness.catalog.dispose(); resetPluginEnabledStateForTests(); pluginUiRegistry.unregisterSettingsSubsection("plugins", "demo"); } };
}

test("the native schema route prepares the same private candidate and saves only its exact public revision", async () => {
  const f = await fixture();
  try {
    const opening = prepareNativePluginConfig("demo", f.catalog, f.config), read = await f.next("plugin.config.read");
    assert.equal(read.payload.candidate_ref, "candidate-a", "same public plugin ID must not select the other candidate");
    read.ok(snapshot); const target = await opening; assert.ok(target); f.config.openTarget(target);
    await f.render(target);
    const input = document.querySelector<HTMLInputElement>('input[aria-label="App ID"]'); assert.ok(input);
    await changeInputValue(input, "changed");
    assert.equal(f.pending.length, 0, "typing stays local during the debounce window");
    await f.view.render(null); assert.equal(f.config.editorSource.getSnapshot()[0].dirty, true);
    await f.render(target);
    assert.equal(document.querySelector<HTMLInputElement>('input[aria-label="App ID"]')?.value, "changed");
    await act(() => new Promise<void>(resolve => setTimeout(resolve, autosaveDebounceMs + 30)));
    const write = await f.next("plugin.config.patch");
    assert.equal(write.payload.candidate_ref, "candidate-a");
    assert.equal(write.payload.schema_revision, "schema");
    assert.equal(write.payload.base_config_revision, "config");
    assert.deepEqual(write.payload.changes, [{ kind: "set", path: ["app_id"], value: "changed", protected_decisions: [] }]);
    await act(async () => write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", generation: 2, changed: true }));
    const refreshed = await f.next("plugin.config.read");
    await act(async () => refreshed.ok({ ...snapshot, config_revision: "next", values: { app_id: "changed" } }));
    assert.equal(f.config.editorSource.getSnapshot()[0].dirty, false);
  } finally { await f.cleanup(); }
});

test("a missing root target never reopens by plugin ID, and an SDK schema declaration rejects ambiguous private candidates", async () => {
  const f = await fixture();
  try {
    await f.render(null);
    assert.equal(document.querySelector("input"), null);
    assert.equal(f.pending.length, 0);
    pluginUiRegistry.unregisterSettingsSubsection("plugins", "demo");
    pluginUiRegistry.registerSettingsSubsection({ slot: "settings.subsection", parentId: "plugins", id: "demo", label: "Demo", pluginId: "demo", Component: createPluginSchemaSettingsSection("demo") });
    f.records.push({ ...f.records[0], candidate_id: "workspace/other", candidate_ref: "other-candidate" });
    await refreshPluginEnabledState();
    await assert.rejects(prepareNativePluginConfig("demo", f.catalog, f.config), /候选已变化/);
    assert.equal(f.pending.length, 0, "ambiguous private records cannot issue a public read against the first row");
  } finally { await f.cleanup(); }
});
