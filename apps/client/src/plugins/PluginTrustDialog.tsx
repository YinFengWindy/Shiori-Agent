import React, { type ReactNode } from "react";
import { compactGhostButtonClass } from "@yinfengwindy/shiori-sdk";
import { ClientConfirmDialog } from "../feedback/ClientConfirmDialog";
import { ClientNotice } from "../feedback/ClientNotice";
import { useClientOverlay } from "../navigation/ClientNavigation";
import type { PluginTrustController } from "./pluginTrustController";
import { usePluginTrustState } from "./usePluginCatalog";
import { pluginTrustDisclosure } from "./pluginTrustDisclosure";

/** One common disclosure; native callbacks preserve the existing queue and roster checks. */
export function PluginTrustDialog({ owner, leading, onConfirm, onClose, onRecover,
  busy: externalBusy = false, confirmDisabled = false, error: externalError = "", recoveryLabel,
}: {
  owner: PluginTrustController; leading?: ReactNode; onConfirm?(): void; onClose?(): void; onRecover?(): void;
  busy?: boolean; confirmDisabled?: boolean; error?: string; recoveryLabel?: string;
}) {
  const state = usePluginTrustState(owner), selection = state.selection, operation = state.operation;
  const close = onClose ?? owner.dismiss;
  const busy = externalBusy || Boolean(operation?.pending);
  useClientOverlay(Boolean(selection), { dismiss: close, canDismiss: () => !busy });
  return <ClientConfirmDialog open={Boolean(selection)} title="信任插件" description={pluginTrustDisclosure}
    confirmLabel={selection?.enable ? "信任并启用" : "确认信任"} cancelLabel={operation?.result ? "关闭" : "取消"}
    busyLabel="正在保存信任…" destructive={false} busy={busy}
    confirmDisabled={confirmDisabled || !selection?.entry || selection.stale || Boolean(operation?.unknown || operation?.result)}
    error={externalError || state.error || (selection?.stale ? "插件内容或状态已变化，请取消后重新确认" : "")}
    leading={leading} onClose={close} onConfirm={onConfirm ?? (() => { void owner.confirm(); })}>
    <div className="grid gap-2 text-body text-ink-secondary">
      {selection?.entry ? <><div>{selection.entry.name} · {selection.entry.version}</div><div>{selection.entry.location_label}</div></>
        : <span role="status">正在读取插件候选…</span>}
      <ClientNotice tone="info" message={state.notice} />
      {operation?.unknown ? <ClientNotice tone="warning" message="原信任操作结果待确认，未重新提交" /> : null}
      {operation?.unknown || recoveryLabel ? <button type="button" className={compactGhostButtonClass} disabled={busy}
        onClick={onRecover ?? (() => { void owner.recover(); })}>{recoveryLabel ?? "查询原操作"}</button> : null}
    </div>
  </ClientConfirmDialog>;
}
