import { useSyncExternalStore } from "react";
import type { StandaloneSettingsSectionProps } from "@yinfengwindy/shiori-sdk";
import { PluginManagementPage } from "../../../../client/src/plugins/PluginManagementPage";
import { useDesktopInstanceOwner } from "../settings/DesktopInstanceContext";
import { useDesktopPluginOwners } from "./DesktopPluginManagementContext";
import { getPluginRosterSnapshot, isPluginEnabled, subscribePluginEnabledState } from "./pluginEnabledStateStore";
import { pluginUiRegistry } from "./pluginUiRegistry";
import { requestPluginTrust } from "./requestPluginTrust";

/** Native custom settings stay live beside the same complete portable management page. */
export function PluginManagementSection({ onSelectSubsection }: Partial<StandaloneSettingsSectionProps> = {}) {
  const { catalog, packages, selectedEntryRef, selectEntry } = useDesktopPluginOwners();
  const instance = useDesktopInstanceOwner();
  const roster = useSyncExternalStore(subscribePluginEnabledState, getPluginRosterSnapshot);
  return <PluginManagementPage catalog={catalog} packages={packages} instance={instance} selectedEntryRef={selectedEntryRef}
    onSelectEntry={entryRef => { void selectEntry(entryRef); }}
    onRequestTrust={(entry, enable) => { void requestPluginTrust(entry, enable); }}
    nativeSettings={entry => {
      const candidate = roster?.find(plugin => plugin.candidateRef === entry.candidate_ref && plugin.trustRef === entry.trust_ref && plugin.id === entry.plugin_id);
      const native = candidate && isPluginEnabled(candidate.id) ? pluginUiRegistry.getSettingsSubsection("plugins", candidate.id) : undefined;
      return native && onSelectSubsection ? { onOpen: () => onSelectSubsection(native.id), label: "设置" } : null;
    }} />;
}
