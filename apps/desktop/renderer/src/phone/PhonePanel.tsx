import type { ClientRole } from "../../../../client/src/api/responses.generated";
import type { ClientEditorIdentity } from "../../../../client/src/navigation/ClientNavigation";
import { PhoneWorkspace } from "../../../../client/src/phone/PhoneWorkspaceView";
import type { PhoneWorkspaceOwner } from "../../../../client/src/phone/phoneWorkspace";
import { usePhoneWorkspaceState } from "../../../../client/src/phone/usePhoneWorkspace";
import { usePhoneClock } from "../../../../client/src/phone/usePhoneClock";
import { accountSnapshot } from "../../../../client/src/accounts/accountDraft";
import { useRoleAssetUrl } from "../../../../client/src/roles/useRoleAssetUrl";
import { pluginUiRegistry } from "../plugins/pluginUiRegistry";
import { usePluginEnabledState } from "../plugins/usePluginEnabledState";
import { PhoneHomeScreen } from "./PhoneHomeScreen";
import { phoneApps } from "./phonePresentation";
import { PhoneShell } from "./PhoneShell";

/** Windows retains its phone skin and channel marks around the shared workspace. */
export function PhonePanel({ role, owner, retainedEditors, onClose }: {
  role: ClientRole; owner: PhoneWorkspaceOwner;
  retainedEditors(): readonly ClientEditorIdentity[]; onClose(): void;
}) {
  const assetUrl = useRoleAssetUrl(), now = usePhoneClock(), enabled = usePluginEnabledState();
  const state = usePhoneWorkspaceState(owner);
  return <aside className="pointer-events-auto flex h-full justify-end" aria-label={`${role.name} 的手机`} data-testid="phone-panel">
    <PhoneShell avatarUrl={role.avatar_resource ? assetUrl(role.avatar_resource.id) : ""} now={now}>
      <PhoneWorkspace owner={owner} retainedEditors={retainedEditors} onClose={onClose} renderHome={({ accounts, onOpen, onOpenSettings }) =>
        <PhoneHomeScreen apps={accounts ? phoneApps(accounts.map(accountSnapshot), role.id, pluginId => pluginUiRegistry.getAccountDetail(pluginId, enabled)) : null}
          error={state.error} onRetry={() => void owner.refresh()} onOpen={onOpen} onOpenSettings={onOpenSettings} />
      } />
    </PhoneShell>
  </aside>;
}
