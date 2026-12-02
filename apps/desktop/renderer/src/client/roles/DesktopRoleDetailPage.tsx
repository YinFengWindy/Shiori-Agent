import { RoleDetailPage, type RoleDetailPageProps } from "../../../../../client/src/roles/RoleDetailPage";
import { RoleMemoryPanel } from "../../memory/RoleMemoryPanel";
import { RoleAccountsPanel } from "../../accounts/RoleAccountsPanel";
import { useRoleAffectionContribution } from "../../plugins/affectionUiRegistry";
import { usePluginEnabledState } from "../../plugins/usePluginEnabledState";
import { PluginRoleSettingsSlot } from "../../plugins/PluginRoleSettingsSlot";
import { useSettingsSnapshot } from "../../roles/useSettingsSnapshot";

/** The shared archive receives only the extension panels available on Windows. */
export function DesktopRoleDetailPage(props: RoleDetailPageProps) {
  const affection = useRoleAffectionContribution(), enabled = usePluginEnabledState();
  const Affection = affection && enabled(affection.pluginId) ? affection.Component : null;
  return <RoleDetailPage {...props} slots={{
    memory: <RoleMemoryPanel roleId={props.activeRoleId} bridgeReady={props.bridgeReady} />,
    accounts: props.activeRoleId ? <RoleAccountsPanel roleId={props.activeRoleId} /> : null,
    affection: Affection ? <Affection roleId={props.activeRoleId} bridgeReady={props.bridgeReady} /> : null,
    capabilities: <DesktopRoleCapabilities {...props} />,
  }} />;
}

function DesktopRoleCapabilities(props: RoleDetailPageProps) {
  const settings = useSettingsSnapshot();
  return <PluginRoleSettingsSlot roleId={props.activeRole?.id ?? null}
      moodCatalog={props.roleForm.moodCatalog} drafts={props.roleForm.pluginSettings} snapshots={props.activeRole?.plugin_state}
      disabled={!props.bridgeReady} devMode={settings?.advanced.devMode === true}
      onChange={pluginSettings => props.onUpdateRoleForm(current => ({ ...current, pluginSettings }))} />;
}
