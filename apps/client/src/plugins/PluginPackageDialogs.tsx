import React, { useState, type ReactNode } from "react";
import { compactGhostButtonClass } from "@yinfengwindy/shiori-sdk";
import { ClientConfirmDialog } from "../feedback/ClientConfirmDialog";
import { useClientOverlay } from "../navigation/ClientNavigation";
import { formatTimestamp } from "../shared/format";
import { checkboxClass } from "../shared/styles";
import type { PluginPackageController } from "./pluginPackageController";
import { usePluginPackageState } from "./usePluginPackage";
import { pluginTrustDisclosure } from "./pluginTrustDisclosure";
import type { ClientEditorIdentity } from "../navigation/clientLeaveGuard";

/** Mount once above routes so preparation and its confirmation survive page changes. */
export function PluginPackageDialogs({ owner, leading }: { owner: PluginPackageController; leading?: ReactNode }) {
  const state = usePluginPackageState(owner), draft = state.draft, preview = draft?.preview, uninstall = state.uninstall;
  const busy = owner.busy(), updating = preview?.action === "update";
  const preparationAction = state.operations.find(item => item.id === draft?.operationId);
  const uninstallAction = state.operations.find(item => item.id === uninstall?.operationId);
  const unknownPreparation = Boolean(draft?.unknown || preparationAction?.unknown);
  const [closingUnknown, setClosingUnknown] = useState<ClientEditorIdentity | null>(null);
  const confirmingClose = Boolean(draft && draft.identity === closingUnknown && unknownPreparation);
  const closePreparation = () => {
    if (draft && unknownPreparation) setClosingUnknown(draft.identity);
    else void owner.cancel();
  };
  useClientOverlay(Boolean(draft), { dismiss: closePreparation, canDismiss: () => !busy });
  useClientOverlay(Boolean(uninstall), { dismiss: owner.closeUninstall, canDismiss: () => !busy });
  useClientOverlay(confirmingClose, { dismiss: () => setClosingUnknown(null), canDismiss: () => !busy });
  return <>
    <ClientConfirmDialog open={Boolean(draft)} title={updating ? "更新插件" : "安装插件"} description={pluginTrustDisclosure}
      leading={leading} destructive={false} confirmLabel={updating ? "信任并更新" : "信任并安装"} busyLabel="处理中…" busy={busy}
      confirmDisabled={!preview || unknownPreparation} error={preparationAction?.error || draft?.error || state.error}
      cancelLabel={unknownPreparation ? "关闭本地准备" : "取消"}
      onClose={closePreparation} onConfirm={() => { void owner.confirm(); }}>
      <div className="grid gap-2 break-words text-body text-ink-secondary">
        {preview ? <><span>{preview.name} · {preview.plugin_id}</span><span>{updating ? `${preview.previous_version} → ` : ""}{preview.version}</span>
          <span>有效期至 {formatTimestamp(preview.expires_at)}</span><span>重启 Windows Shiori 后生效。</span></> : <span role="status">{draft?.pending ? "正在准备安装包…" : "安装包预览暂不可用"}</span>}
        {draft?.unknown || preparationAction?.unknown ? <><span>原操作结果待确认，未重复提交。</span>
          <button type="button" className={compactGhostButtonClass} disabled={busy} onClick={() => { if (preparationAction?.unknown) void owner.recover(preparationAction.id); else void owner.recoverPreview(); }}>查询原操作</button></> : null}
      </div>
    </ClientConfirmDialog>
    <ClientConfirmDialog open={Boolean(uninstall)} title="卸载插件" description="重启 Windows Shiori 后完成卸载。默认保留插件数据和配置。"
      leading={leading} destructive confirmLabel="卸载" busyLabel="处理中…" busy={busy} confirmDisabled={Boolean(uninstallAction?.unknown)}
      error={uninstallAction?.error || state.error} onClose={owner.closeUninstall} onConfirm={() => { void owner.uninstall(); }}>
      <div className="grid gap-2 text-body text-ink-secondary"><span>{uninstall?.entry.name} · {uninstall?.entry.version}</span>
        <label className="flex items-center gap-2"><input type="checkbox" className={checkboxClass} checked={uninstall?.deleteData ?? false}
          disabled={busy || Boolean(uninstallAction?.unknown)} onChange={event => owner.setDeleteData(event.target.checked)} />同时删除插件数据</label>
        {uninstall?.deleteData ? <span className="text-danger-text">插件的独立数据和配置将在重启时永久删除。</span> : null}
        {uninstallAction?.unknown ? <><span>原卸载结果待确认。</span><button type="button" className={compactGhostButtonClass} disabled={busy} onClick={() => { void owner.recover(uninstallAction.id); }}>查询原操作</button></> : null}
      </div>
    </ClientConfirmDialog>
    <ClientConfirmDialog open={confirmingClose} title="关闭本地准备" confirmLabel="关闭本地准备" destructive={false} busy={busy}
      description="原操作结果仍未知，可能仍会完成。关闭只放弃本地准备，不代表后端操作已取消。"
      onClose={() => setClosingUnknown(null)} onConfirm={() => {
        if (closingUnknown) void owner.closeUnknownPreparation(closingUnknown);
        setClosingUnknown(null);
      }} />
  </>;
}
