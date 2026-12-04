import React, { useEffect, useMemo, useSyncExternalStore } from "react";
import { SettingsGroup } from "@yinfengwindy/shiori-sdk";
import { useClientApplication } from "../application/ClientApplication";
import { useClientHost } from "../platform/ClientHost";
import { useClientOverlay } from "../navigation/ClientNavigation";
import { ClientConfirmDialog } from "../feedback/ClientConfirmDialog";
import { InlineError } from "../shared/feedback/InlineError";
import { compactDangerTextButtonClass } from "../shared/styles";
import { formatTimestamp } from "../shared/format";
import { AccountAvatar } from "../accounts/AccountAvatar";
import type { AccountPlatform } from "../accounts/AccountList";
import { createIdentitiesController } from "./identitiesController";
import { PairingCodePanel } from "./PairingCodePanel";
/** Same host identity page in both shells; codes exist only while this page is mounted. */
export function IdentityPage({ channels = [] }: { channels?: readonly AccountPlatform[] }) {
  const services = useClientApplication(), host = useClientHost();
  const owner = useMemo(() => createIdentitiesController(services), [services]);
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  useEffect(() => { void owner.refresh(); return () => owner.dispose(); }, [owner]);
  useClientOverlay(Boolean(state.pendingUnbind), { dismiss: owner.cancelUnbind, canDismiss: () => !state.unbinding });
  return <section className="grid gap-4">
    <PairingCodePanel code={state.code?.code ?? null} remainingMs={state.code ? Date.parse(state.code.expires_at) - state.now : 0} busy={state.creating} error={state.codeError} onCreate={() => { void owner.createCode(); }} />
    {state.error ? <InlineError message={state.error} /> : null}
    <SettingsGroup title="已绑定"><ul className="grid list-none p-0">{state.identities?.map(identity => {
      const channel = channels.find(item => item.pluginId === identity.plugin_id);
      return <li key={identity.id} className="flex items-center gap-3 border-b border-line-soft py-3">
        <AccountAvatar avatarUrl={identity.avatar_resource ? host.assetUrl(identity.avatar_resource.id) : ""} Icon={channel?.Icon} />
        <span className="grid min-w-0 flex-1"><span>{channel?.label || identity.plugin_id} · {identity.user_id}</span><span className="text-body-sm text-ink-muted">{identity.scope === "platform" ? "全平台" : `仅 ${identity.account_label || identity.account_id}`} · {formatTimestamp(identity.bound_at)}</span></span>
        <button className={compactDangerTextButtonClass} onClick={() => owner.requestUnbind(identity)}>解除绑定</button>
      </li>;
    })}</ul></SettingsGroup>
    <ClientConfirmDialog open={Boolean(state.pendingUnbind)} title="解除绑定" description={state.pendingUnbind ? `解除 ${state.pendingUnbind.user_id} 的平台身份绑定？` : ""} confirmLabel="解除绑定" busy={state.unbinding} error={state.unbindError} onClose={owner.cancelUnbind} onConfirm={() => { void owner.confirmUnbind(); }} />
  </section>;
}
