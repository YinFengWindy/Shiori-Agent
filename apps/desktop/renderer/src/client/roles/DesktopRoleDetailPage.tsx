import { RoleDetailPage, type RoleDetailPageProps } from "../../../../../client/src/roles/RoleDetailPage";
import { RoleMemoryPanel } from "../../memory/RoleMemoryPanel";
import { RoleAccountsPanel } from "../../accounts/RoleAccountsPanel";
import { useRoleAffectionContribution } from "../../plugins/affectionUiRegistry";
import { usePluginEnabledState } from "../../plugins/usePluginEnabledState";
import { PluginRoleSettingsSlot } from "../../plugins/PluginRoleSettingsSlot";
import { useSettingsController } from "../../../../../client/src/settings/SettingsContext";
import type { AccountsController } from "../../../../../client/src/accounts/accountsController";
import type { ClientEditorIdentity } from "../../../../../client/src/navigation/ClientNavigation";

/** The shared archive receives only the extension panels available on Windows. */
export function DesktopRoleDetailPage({ activeRoleId, accountsOwner, retainedRoleEditors, ...props }: RoleDetailPageProps & {
  activeRoleId: string;
  accountsOwner: AccountsController; retainedRoleEditors(): readonly ClientEditorIdentity[];
}) {
  const affection = useRoleAffectionContribution(), enabled = usePluginEnabledState();
  const Affection = affection && enabled(affection.pluginId) ? affection.Component : null;
  return <RoleDetailPage {...props} slots={{
    memory: <RoleMemoryPanel roleId={activeRoleId} bridgeReady={props.bridgeReady} />,
    accounts: activeRoleId ? <RoleAccountsPanel owner={accountsOwner} retainedEditors={retainedRoleEditors} /> : null,
    affection: Affection ? <Affection roleId={activeRoleId} bridgeReady={props.bridgeReady} /> : null,
    capabilities: <DesktopRoleCapabilities {...props} />,
  }} />;
}

function DesktopRoleCapabilities(props: RoleDetailPageProps) {
  const settings = useSettingsController();
  return <PluginRoleSettingsSlot roleId={props.activeRole?.id ?? null}
      moodCatalog={props.roleForm.moodCatalog} drafts={props.roleForm.pluginSettings} snapshots={props.activeRole?.plugin_state}
      disabled={!props.bridgeReady} devMode={settings.snapshot?.advanced.dev_mode === true}
      onChange={pluginSettings => props.onUpdateRoleForm(current => ({ ...current, pluginSettings }))} />;
}
