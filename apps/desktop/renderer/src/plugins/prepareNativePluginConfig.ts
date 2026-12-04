import type { ClientPluginCatalogEntry } from "../../../../client/src/api/responses.generated";
import type { PluginCatalogController } from "../../../../client/src/plugins/pluginCatalogController";
import type { PluginConfigController } from "../../../../client/src/plugins/pluginConfigController";
import { getPluginRosterSnapshot, refreshPluginEnabledState } from "./pluginEnabledStateStore";
import { pluginSchemaSettingsBinding } from "./pluginSchemaSettingsSectionFactory";
import { pluginUiRegistry } from "./pluginUiRegistry";

/** First native navigation resolves one private record, then prepares its exact public schema. */
export async function prepareNativePluginConfig(subsection: string, catalog: PluginCatalogController, config: PluginConfigController) {
  const registration = pluginUiRegistry.getSettingsSubsection("plugins", subsection);
  const binding = registration && pluginSchemaSettingsBinding(registration.Component);
  if (!binding) return undefined;
  let candidateRef = binding.candidateRef;
  if (candidateRef === undefined) {
    const roster = getPluginRosterSnapshot() ?? await refreshPluginEnabledState();
    const records = roster.filter(plugin => plugin.id === binding.pluginId);
    if (records.length !== 1) throw new Error("插件候选已变化，请重新选择当前插件");
    candidateRef = records[0].candidateRef;
  }
  if (!candidateRef) throw new Error("插件候选不可用，请刷新插件列表");
  const findEntry = (): ClientPluginCatalogEntry | undefined => catalog.getSnapshot().catalog?.plugins.find(entry => entry.candidate_ref === candidateRef);
  let entry = findEntry();
  if (!entry) { await catalog.refresh(); entry = findEntry(); }
  if (!entry) throw new Error("插件候选已变化，请重新选择当前插件");
  const target = await config.prepareCandidate(entry);
  if (!target) throw new Error(config.getSnapshot().error || "插件配置暂不可用");
  return target;
}
