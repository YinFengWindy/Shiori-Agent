import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { compactGhostButtonClass } from "@yinfengwindy/shiori-sdk";
import { DialogFrame } from "@yinfengwindy/shiori-sdk/host-internal";
import { useClientOverlay, useClientNavigationContext, type ClientEditorIdentity } from "../../../../client/src/navigation/ClientNavigation";
import { useAccountsState } from "../../../../client/src/accounts/useAccounts";
import type { AccountsController } from "../../../../client/src/accounts/accountsController";
import { accountSnapshot } from "../../../../client/src/accounts/accountDraft";
import { AccountAvatar } from "../../../../client/src/accounts/AccountAvatar";
import { AccountDangerZone } from "../../../../client/src/accounts/AccountDangerZone";
import { AccountStatusCard } from "../../../../client/src/accounts/AccountStatusCard";
import { AccountResponseRulesEditor } from "../../../../client/src/accounts/AccountResponseRulesEditor";
import { pluginUiRegistry } from "../plugins/pluginUiRegistry";
import { usePluginEnabledState } from "../plugins/usePluginEnabledState";
import { InlineError } from "../shared/feedback/InlineError";
import { AccountDetailActionsTarget } from "./AccountDetailActions";

/** Preserve real platform slots; only explicit creation passes SDK account=null. */
export function AccountDetailDialog({ owner, retainedEditors }: {
  owner: AccountsController; retainedEditors(): readonly ClientEditorIdentity[];
}) {
  const state = useAccountsState(owner), navigation = useClientNavigationContext(), selected = state.selected;
  const editor = selected?.kind === "existing" ? state.editors.find(item => item.account.id === selected.accountId && item.account.account_version === selected.version) : undefined;
  const account = editor?.account;
  const close = () => { void navigation.request({ retainedEditors: retainedEditors().filter(identity => identity !== editor?.identity),
    commit: () => { if (editor) owner.closeEditor(editor.identity); else owner.closeSelection(); } }); };
  useClientOverlay(Boolean(selected), { dismiss: close });
  const isPluginEnabled = usePluginEnabledState();
  const pluginId = selected?.kind === "create" ? selected.pluginId : account?.plugin_id ?? "";
  const controls = pluginUiRegistry.getAccountDetail(pluginId, isPluginEnabled), PlatformControls = controls?.Component;
  const [actionsTarget, setActionsTarget] = useState<HTMLElement | null>(null);
  const existing = account ? accountSnapshot(account) : null;
  const onChanged = (accountId?: string) => {
    if (owner.getSnapshot().roleId !== state.roleId || owner.getSnapshot().selected !== selected) return;
    // SDK invokes this void callback without awaiting it. The owner retains an
    // already-created ID and catches read failures separately from creation.
    if (accountId) void owner.created(accountId);
    else void owner.refresh();
  };
  return <Dialog.Root open={Boolean(selected)} onOpenChange={open => { if (!open) close(); }}>
    <DialogFrame wide divided closeLabel="关闭账号详情" bodyClassName="pb-1"
      leading={<AccountAvatar avatarUrl={account?.avatar_url ?? ""} Icon={controls?.Icon} size="lg" />}
      title={account ? account.display_name || account.platform_account_id : selected?.kind === "create" ? `添加 ${controls?.label || pluginId} 账号` : "账号详情"}>
      {state.error ? <InlineError message={selected?.kind === "existing" && selected.version === null ? `账号已创建，详情读取失败：${state.error}` : state.error}
        actions={<button type="button" className={compactGhostButtonClass} disabled={state.loading} onClick={() => void owner.refresh()}>重试</button>} /> : null}
      {selected?.kind === "existing" && (!editor || editor.stale) ? <p role="status">{state.loading ? "正在读取账号…" : "账号已失效，请返回列表重新选择"}</p> : null}
      {PlatformControls && (selected?.kind === "create" || (existing && !editor?.stale)) ? <section aria-label="平台设置">
        <AccountDetailActionsTarget value={actionsTarget}><PlatformControls key={account?.account_version ?? "create"} account={existing} roleId={state.roleId} onChanged={onChanged} /></AccountDetailActionsTarget>
      </section> : existing ? <AccountStatusCard account={existing} /> : null}
      {editor ? <div className="grid gap-6 pt-6"><AccountResponseRulesEditor owner={owner} editor={editor} />
        <AccountDangerZone owner={owner} account={editor.account} onDeleted={owner.closeSelection} onActionsTarget={setActionsTarget} /></div> : null}
    </DialogFrame>
  </Dialog.Root>;
}
