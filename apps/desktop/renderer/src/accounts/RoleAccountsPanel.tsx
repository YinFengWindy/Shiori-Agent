import type { AccountsController } from "../../../../client/src/accounts/accountsController";
import { AccountList } from "../../../../client/src/accounts/AccountList";
import { useAccountsState } from "../../../../client/src/accounts/useAccounts";
import { useClientNavigationContext, type ClientEditorIdentity } from "../../../../client/src/navigation/ClientNavigation";
import { AccountDetailDialog } from "./AccountDetailDialog";
import { pluginUiRegistry } from "../plugins/pluginUiRegistry";
import { usePluginEnabledState } from "../plugins/usePluginEnabledState";

/** Windows metadata and private forms surround the root-owned public account workspace. */
export function RoleAccountsPanel({ owner, retainedEditors }: {
  owner: AccountsController; retainedEditors(): readonly ClientEditorIdentity[];
}) {
  const state = useAccountsState(owner), navigation = useClientNavigationContext();
  const isPluginEnabled = usePluginEnabledState();
  const platforms = pluginUiRegistry.listAccountDetails(isPluginEnabled);
  const open = (commit: () => void) => { void navigation.request({ retainedEditors: retainedEditors(), commit }); };
  return <div className="grid gap-3">
    <AccountList platforms={platforms} accounts={state.accounts} error={state.error} onRefresh={() => void owner.refresh()}
      onOpen={account => open(() => owner.openAccount(account))} onCreate={pluginId => open(() => owner.openCreate(pluginId))} />
    {state.selected ? <AccountDetailDialog owner={owner} retainedEditors={retainedEditors} /> : null}
  </div>;
}
