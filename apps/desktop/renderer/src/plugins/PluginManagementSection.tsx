import { useSyncExternalStore } from "react";
import { compactGhostButtonClass, type StandaloneSettingsSectionProps } from "@yinfengwindy/shiori-sdk";
import { PluginManagementPage } from "../../../../client/src/plugins/PluginManagementPage";
import { PluginSchemaSettingsSection } from "../../../../client/src/plugins/PluginSchemaSettingsSection";
import { usePluginConfigState } from "../../../../client/src/plugins/usePluginConfig";
import { ClientNotice } from "../../../../client/src/feedback/ClientNotice";
import { useDesktopInstanceOwner } from "../settings/DesktopInstanceContext";
import { useDesktopPluginOwners } from "./DesktopPluginManagementContext";
import { getPluginRosterSnapshot, isPluginEnabled, subscribePluginEnabledState } from "./pluginEnabledStateStore";
import { pluginUiRegistry } from "./pluginUiRegistry";
import { requestPluginTrust } from "./requestPluginTrust";

/** Native custom settings stay live beside the same complete portable management page. */
export function PluginManagementSection({ onSelectSubsection }: Partial<StandaloneSettingsSectionProps> = {}) {
  const { catalog, packages, config, configTarget, selectedEntryRef, selectEntry, openConfig } = useDesktopPluginOwners();
  const instance = useDesktopInstanceOwner(), state = usePluginConfigState(config);
  const roster = useSyncExternalStore(subscribePluginEnabledState, getPluginRosterSnapshot);
  if (configTarget) return <div className="grid gap-4">
    <button type="button" className={compactGhostButtonClass} onClick={() => onSelectSubsection?.("list")}>返回插件列表</button>
    <PluginSchemaSettingsSection owner={config} target={configTarget} />
  </div>;
  return <>
    <ClientNotice tone="error" message={state.error} />
    <PluginManagementPage catalog={catalog} packages={packages} instance={instance} selectedEntryRef={selectedEntryRef}
      onSelectEntry={entryRef => { void selectEntry(entryRef); }} onOpenConfig={entry => { void openConfig(entry); }}
      onRequestTrust={(entry, enable) => { void requestPluginTrust(entry, enable); }}
      nativeSettings={entry => {
        const candidate = roster?.find(plugin => plugin.candidateRef === entry.candidate_ref && plugin.trustRef === entry.trust_ref && plugin.id === entry.plugin_id);
        const native = candidate && isPluginEnabled(candidate.id) ? pluginUiRegistry.getSettingsSubsection("plugins", candidate.id) : undefined;
        return native && onSelectSubsection ? { onOpen: () => onSelectSubsection(native.id), label: "设置" } : null;
      }} />
  </>;
}
