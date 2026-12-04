import type { ClientPluginCatalog, ClientPluginCatalogEntry } from "../api/responses.generated";
import { roleHarness } from "../roles/roleTestHarness";
import { createPluginCatalogController } from "./pluginCatalogController";

/** Synthetic same-ID candidates retain distinct real formal target references. */
export function pluginEntry(candidate = "candidate-a"): ClientPluginCatalogEntry {
  return { candidate_ref: candidate, trust_ref: `trust-${candidate}`, entry_ref: candidate,
    plugin_id: "plugin", name: "Plugin", description: "Description", version: "1.0.0", source: "workspace", location_label: "工作区插件",
    category: "feature", state: "UNTRUSTED", enabled: false, can_toggle: true, can_trust: true, trusted: false,
    supports_hot_unload: true, trust_pending_restart: false, activation_pending: false, renderer_failed: false, account_error_count: 0,
    diagnostic: null, channels: [], dependencies: [], has_config_schema: true, has_custom_entry: false, account_managed_schema: false,
    can_uninstall: true, can_update: true, pending: null };
}

/** Real generated catalog envelope over synthetic candidates. */
export function testCatalog(plugins = [pluginEntry()]): ClientPluginCatalog {
  return { epoch: "epoch", generation: 1, revision: "revision-1", plugins };
}

/** Actual admitted API/event/session owners; responses are controlled by the caller. */
export async function pluginHarness(plugins = [pluginEntry()]) {
  const harness = roleHarness();
  harness.services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  const catalog = createPluginCatalogController(harness.services);
  catalog.connect(true);
  (await harness.next("plugins.catalog")).ok(testCatalog(plugins));
  await new Promise<void>(resolve => setImmediate(resolve));
  return { ...harness, catalog };
}
