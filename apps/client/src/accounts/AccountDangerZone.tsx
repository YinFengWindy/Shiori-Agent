import React from "react";
import { TrashIcon } from "@phosphor-icons/react";
import type { ClientAccount } from "../api/responses.generated";
import { compactDangerTextButtonClass } from "../shared/styles";
import { ClientConfirmDialog } from "../feedback/ClientConfirmDialog";
import { useClientOverlay } from "../navigation/ClientNavigation";
import type { AccountsController } from "./accountsController";
import { useAccountsState } from "./useAccounts";
/** The real plugin action portal target stays adjacent to the shared delete action. */
export function AccountDangerZone({ owner, account, onDeleted, onActionsTarget }: {
  owner: AccountsController; account: ClientAccount; onDeleted(): void; onActionsTarget?(element: HTMLElement | null): void;
}) {
  const state = useAccountsState(owner), pending = state.deletion;
  useClientOverlay(Boolean(pending), { dismiss: owner.cancelDelete, canDismiss: () => !state.deleting });
  return <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft pt-4">
    <div ref={onActionsTarget} className="flex flex-wrap items-center gap-1" />
    <button type="button" className={compactDangerTextButtonClass} onClick={() => owner.requestDelete(account)}><TrashIcon className="h-4 w-4" />删除账号</button>
    <ClientConfirmDialog open={Boolean(pending)} title="删除账号" description={pending ? `“${pending.platform} · ${pending.display_name || pending.platform_account_id}” 的凭据和平台数据会被清除，历史消息保留。` : ""} confirmLabel="确认删除"
      busy={state.deleting} confirmDisabled={state.deletionUnknown} error={state.deletionError} onClose={owner.cancelDelete}
      onConfirm={() => { void owner.confirmDelete().then(deleted => { if (deleted) onDeleted(); }); }} />
  </div>;
}
