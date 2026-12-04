import assert from "node:assert/strict";
import { before, test } from "node:test";
import { act, useMemo, useState } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientNavigationProvider, useClientNavigation } from "../../../../client/src/navigation/ClientNavigation";
import { createPluginTrustController } from "../../../../client/src/plugins/pluginTrustController";
import { createPluginConfigController, type PluginConfigTarget } from "../../../../client/src/plugins/pluginConfigController";
import { createPluginPackageController } from "../../../../client/src/plugins/pluginPackageController";
import { createInstanceController } from "../../../../client/src/instance/instanceController";
import { createDiagnosticsController } from "../../../../client/src/diagnostics/diagnosticsController";
import { pluginEntry, pluginHarness, testCatalog } from "../../../../client/src/plugins/pluginTestHarness";
import { testHost } from "../../../../client/src/roles/roleTestHarness";
import { DesktopInstanceProvider } from "../settings/DesktopInstanceContext";
import { DesktopPluginManagementProvider } from "./DesktopPluginManagementContext";
import { refreshPluginEnabledState, resetPluginEnabledStateForTests } from "./pluginEnabledStateStore";
import { pluginUiRegistry } from "./pluginUiRegistry";

let PluginManagementSection: typeof import("./PluginManagementSection").PluginManagementSection;
let PluginTrustHost: typeof import("./PluginTrustHost").PluginTrustHost;
let DesktopPluginPackageDialogs: typeof import("./DesktopPluginPackageDialogs").DesktopPluginPackageDialogs;
before(async () => {
  const view = await mountTestComponent(null);
  ({ PluginManagementSection } = await import("./PluginManagementSection"));
  ({ PluginTrustHost } = await import("./PluginTrustHost"));
  ({ DesktopPluginPackageDialogs } = await import("./DesktopPluginPackageDialogs"));
  await view.cleanup();
});

async function fixture(untrusted = false) {
  resetPluginEnabledStateForTests();
  let trusted = !untrusted;
  const nativeOpens: string[] = [];
  pluginUiRegistry.registerSettingsSubsection({ slot: "settings.subsection", parentId: "plugins", id: "demo", label: "Native Demo", pluginId: "demo", Component: () => null });
  const row = () => ({ ...pluginEntry("candidate-native"), plugin_id: "demo", name: "Native candidate", enabled: trusted, trusted, can_trust: !trusted,
    state: trusted ? "ACTIVE" : "UNTRUSTED", account_managed_schema: true });
  const other = { ...pluginEntry("candidate-other"), plugin_id: "demo", name: "Other candidate", can_trust: false, state: "CONFLICT", enabled: false, can_toggle: false };
  const harness = await pluginHarness([row(), other]);
  const trust = createPluginTrustController(harness.services, harness.catalog), config = createPluginConfigController(harness.services, harness.catalog);
  const host = testHost(), packages = createPluginPackageController(harness.services, host, harness.catalog), instance = createInstanceController(harness.services);
  const diagnostics = createDiagnosticsController(harness.services, host, instance);
  const view = await mountTestComponent(null, { windowGlobals: { miraDesktop: {
    applicationSessionId: async () => "native-management", onEvent: () => () => undefined,
    invoke: async ({ method }: { method: string }) => {
      assert.equal(method, "plugins.list", "portable management never falls back to private mutation/config endpoints");
      return { id: "native", type: "response", method, error: null, payload: { plugins: [{
        id: "demo", name: "Native candidate", candidate_id: "workspace/demo", candidate_ref: "candidate-native", trust_ref: "trust-candidate-native",
        source: "workspace", directory: "workspace/demo", version: "1", description: "", enabled: trusted, state: trusted ? "ACTIVE" : "UNTRUSTED",
        can_toggle: trusted, can_trust: !trusted, trusted, trust_fingerprint: trusted ? null : "fingerprint", content_fingerprint: "fingerprint", error: "", diagnostic: null,
        has_config_schema: true, inject: ["accounts"], channels: [], supports_hot_unload: true,
      }] } };
    },
  } } });
  await refreshPluginEnabledState();
  function Root() {
    const [configTarget, setTarget] = useState<PluginConfigTarget | null>(null), [selectedEntryRef, select] = useState<string | null>(null);
    const sources = useMemo(() => [config.editorSource, packages.editorSource], []);
    const navigation = useClientNavigation({ lifetime: "test", editorSources: sources });
    return <ClientNavigationProvider navigation={navigation}><DesktopInstanceProvider owner={instance} diagnostics={diagnostics}>
      <DesktopPluginManagementProvider owners={{ catalog: harness.catalog, trust, packages, config, configTarget, selectedEntryRef,
        selectEntry: async entryRef => { await navigation.request({ retainedEditors: packages.retainedEditors(), commit() { select(entryRef); } }); },
        openConfig: async entry => { const target = await config.prepareCandidate(entry); if (target) await navigation.request({ retainedEditors: config.retainedEditors(target), commit() { config.openTarget(target); setTarget(target); } }); },
      }}>
        <PluginManagementSection onSelectSubsection={subsection => nativeOpens.push(subsection)} />
        <PluginTrustHost ready owner={trust} /><DesktopPluginPackageDialogs />
      </DesktopPluginManagementProvider>
    </DesktopInstanceProvider></ClientNavigationProvider>;
  }
  return { ...harness, view, config, row, other, nativeOpens, render: () => view.render(<Root />), grant: () => { trusted = true; },
    cleanup: async () => { await view.cleanup(); config.dispose(); trust.dispose(); packages.dispose(); diagnostics.dispose(); instance.dispose(); harness.catalog.dispose(); resetPluginEnabledStateForTests(); pluginUiRegistry.unregisterSettingsSubsection("plugins", "demo"); } };
}

test("native custom settings match the actual candidate while generic account-managed schema remains editable", async () => {
  const f = await fixture();
  try {
    await f.render();
    const native = document.querySelector<HTMLButtonElement>('[aria-label="Native candidate 设置"]'); assert.ok(native);
    assert.equal(document.querySelector('[aria-label="Other candidate 设置"]'), null, "same plugin ID cannot borrow another candidate's native UI");
    await act(async () => native.click()); assert.deepEqual(f.nativeOpens, ["demo"]);
    const generic = document.querySelector<HTMLButtonElement>('[aria-label="Native candidate 通用配置"]'); assert.ok(generic);
    await act(async () => generic.click());
    const request = await f.next("plugin.config.read");
    assert.equal(request.payload.candidate_ref, "candidate-native");
    await act(async () => request.ok({ epoch: "epoch", generation: 1, candidate_ref: "candidate-native", plugin_id: "demo",
      schema_revision: "schema", config_revision: "config", status: "editable", reason: "", schema: { type: "object", properties: { label: { type: "string" } } },
      values: { label: "current value" }, protected_fields: [], atomic_fields: [] }));
    assert.equal(document.querySelector<HTMLInputElement>('input[aria-label="label"]')?.value, "current value");
    assert.ok(Array.from(document.querySelectorAll("button")).find(button => button.textContent === "返回插件列表"));
  } finally { await f.cleanup(); }
});

test("manual enable uses the same root native trust queue and never sends the legacy private trust mutation", async () => {
  const f = await fixture(true);
  try {
    await f.render();
    const toggle = document.querySelector<HTMLButtonElement>('[aria-label="启用 Native candidate"]'); assert.ok(toggle);
    await act(async () => toggle.click());
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 1);
    const confirm = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(button => button.textContent === "信任并启用"); assert.ok(confirm);
    await act(async () => confirm.click());
    const write = await f.next("plugins.trust.confirm");
    assert.equal(write.payload.candidate_ref, "candidate-native"); assert.equal(write.payload.enable, true);
    await act(async () => { f.grant(); write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", generation: 2, changed: true, trusted: true, activation: "active" }); });
    const read = await f.next("plugins.catalog");
    await act(async () => { read.ok(testCatalog([f.row(), f.other])); await new Promise<void>(resolve => setImmediate(resolve)); });
    assert.equal(document.querySelector('[role="dialog"]'), null);
    assert.equal(toggle.getAttribute("aria-checked"), "true");
  } finally { await f.cleanup(); }
});
