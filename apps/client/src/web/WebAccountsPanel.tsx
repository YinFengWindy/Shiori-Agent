import React from "react";
import { Dialog } from "@base-ui/react/dialog";
import { DialogFrame } from "@yinfengwindy/shiori-sdk/host-internal";
import { AccountList } from "../accounts/AccountList";
import { AccountStatusCard } from "../accounts/AccountStatusCard";
import { AccountDangerZone } from "../accounts/AccountDangerZone";
import { AccountResponseRulesEditor } from "../accounts/AccountResponseRulesEditor";
import { accountSnapshot } from "../accounts/accountDraft";
import type { AccountsController, AccountTarget } from "../accounts/accountsController";
import { useAccountsState } from "../accounts/useAccounts";
import { useClientNavigationContext, useClientOverlay, type ClientEditorIdentity } from "../navigation/ClientNavigation";
import { ClientNotice } from "../feedback/ClientNotice";

/** Browser account access remains complete without private platform login forms. */
export function WebAccountsPanel({ owner, target, retainedEditors, onOpen, onClosed }: { owner: AccountsController; target?: AccountTarget; retainedEditors(): readonly ClientEditorIdentity[]; onOpen(target: AccountTarget): void; onClosed(): void }) {
  const state = useAccountsState(owner), navigation = useClientNavigationContext();
  const selected = state.selected;
  const editor = selected?.kind === "existing" ? state.editors.find(item => item.account.id === selected.accountId && item.account.account_version === selected.version) : undefined;
  const close = () => { void navigation.request({ retainedEditors: retainedEditors().filter(identity => identity !== editor?.identity),
    commit: () => { if (editor) owner.closeEditor(editor.identity); else owner.closeSelection(); onClosed(); } }); };
  // Route visibility survives the interval between an acknowledged deletion and
  // its follow-up refresh; owner selection alone must not replay that history entry.
  useClientOverlay(Boolean(target), { dismiss: close });
  return <>
    <AccountList accounts={state.accounts} error={state.error} onRefresh={() => void owner.refresh()}
      onOpen={account => onOpen({ accountId: account.id, version: account.account_version })} />
    <Dialog.Root open={Boolean(target)} onOpenChange={open => { if (!open) close(); }}>
      <DialogFrame wide divided title={editor?.account.display_name || editor?.account.platform_account_id || "账号详情"} closeLabel="关闭账号详情">
        <ClientNotice tone="error" message={state.error} />
        {editor && !editor.stale ? <div className="grid gap-6"><AccountStatusCard account={accountSnapshot(editor.account)} />
          <AccountResponseRulesEditor owner={owner} editor={editor} />
          <AccountDangerZone owner={owner} account={editor.account} onDeleted={onClosed} /></div>
          : <p role="status">{state.loading ? "正在读取账号…" : "账号已失效，请返回列表重新选择"}</p>}
      </DialogFrame>
    </Dialog.Root>
  </>;
}
