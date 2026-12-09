import React, { useEffect, useState, type ReactNode } from "react";
import { ArrowClockwise } from "@phosphor-icons/react";
import { compactGhostButtonClass, SettingsField, SettingsGroup, SettingsToggleField, settingsGroupStackClass, settingsInputClass } from "@yinfengwindy/shiori-sdk";
import { ClientNotice } from "../feedback/ClientNotice";
import { ClientConfirmDialog } from "../feedback/ClientConfirmDialog";
import { useClientOverlay } from "../navigation/ClientNavigation";
import { useWindowActivity } from "../shared/useWindowActivity";
import { compactPrimaryButtonClass } from "../shared/styles";
import { RemoteDeviceList } from "./RemoteDeviceList";
import { RemotePairingPanel } from "./RemotePairingPanel";
import { remoteAccessDirty } from "./remoteAccessDraft";
import type { RemoteAccessController } from "./remoteAccessController";
import { useRemoteAccessState } from "./useRemoteAccess";

/** Complete connected-backend access settings; native decoration is a presentation slot. */
export function RemoteAccessPage({ owner, confirmationLeading, deviceFirst = false }: { owner: RemoteAccessController; confirmationLeading?: ReactNode; deviceFirst?: boolean }) {
  const state = useRemoteAccessState(owner);
  const { visible } = useWindowActivity();
  const [now, setNow] = useState(Date.now);
  useEffect(() => { owner.setVisible(visible); return () => owner.setVisible(false); }, [owner, visible]);
  useEffect(() => {
    if (!state.pairing || !visible) return;
    const countdown = window.setInterval(() => { const next = Date.now(); setNow(next); owner.expirePairing(next); }, 1000);
    const polling = window.setInterval(() => { void owner.refresh(); }, 3000);
    return () => { window.clearInterval(countdown); window.clearInterval(polling); };
  }, [owner, state.pairing, visible]);
  const { status, draft, operation, confirmation } = state;
  const dirty = remoteAccessDirty(status, draft);
  const pending = Boolean(operation?.pending);
  const unavailable = !state.connected || !status || !draft || Boolean(operation?.unknown) || state.needsReadback;
  useClientOverlay(Boolean(confirmation), { dismiss: owner.dismissConfirmation, canDismiss: () => !pending });
  const confirmationTitle = confirmation?.intent.kind === "revoke" ? "撤销设备"
    : confirmation?.intent.patch.enabled === false ? "关闭设备连接" : "更改外网地址";
  const confirmationDescription = confirmation?.intent.kind === "revoke"
    ? `${confirmation.intent.device.name} 将立即断开，再次连接需要重新配对。${confirmation.intent.device.id === status?.current_device_id ? "当前设备需使用 Windows 本机生成的新二维码重新配对。" : ""}`
    : confirmation?.intent.patch.enabled === false ? "已配对设备将断开；重新开启需要在 Windows 本机的连接设置中操作。"
      : "已有设备的连接凭据会失效，需要在新地址重新配对。";
  const networkFields = <>
    <form onSubmit={event => { event.preventDefault(); void owner.save(); }}>
      <fieldset disabled={unavailable} className="grid min-w-0 gap-4 border-0 p-0">
        <SettingsField label="外网地址">
          <input aria-label="外网地址" className={settingsInputClass} type="url" placeholder="https://shiori.example.com" autoComplete="off" spellCheck={false}
            value={draft?.origin ?? ""} onChange={event => owner.updateDraft({ origin: event.target.value })} />
        </SettingsField>
        <SettingsField label="后端接入端口">
          <input aria-label="后端接入端口" className={settingsInputClass} inputMode="numeric" title="1024–65535"
            value={draft?.port ?? ""} onChange={event => owner.updateDraft({ port: event.target.value })} />
        </SettingsField>
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" className={compactPrimaryButtonClass} disabled={!dirty || pending}>{pending ? "正在保存…" : "保存地址"}</button>
          {dirty ? <button type="button" className={compactGhostButtonClass} disabled={pending} onClick={owner.restore}>还原</button> : null}
        </div>
      </fieldset>
    </form>
    {status ?
      <SettingsField label="Tunnel 后端目标"><output className="select-all break-all font-mono">{status.local_url}</output></SettingsField>
    : null}
    <div className="grid gap-3 pb-5"><div className="flex flex-wrap items-center gap-3">
      <button type="button" className={compactGhostButtonClass} disabled={unavailable || pending || dirty || state.checking || status?.listener_state !== "listening"} onClick={() => void owner.checkConnection()}>
        <ArrowClockwise className="h-4 w-4" aria-hidden="true" />{state.checking ? "正在检查…" : "检查外网连接"}
      </button>
      {state.check?.ok ? <span className="text-body-sm text-success-text" role="status">{state.check.message}</span> : null}
    </div><ClientNotice tone="error" message={state.check && !state.check.ok ? state.check.message : ""} /></div>
  </>;
  return <div className={settingsGroupStackClass}>
    <ClientNotice tone="error" message={state.error} />
    <ClientNotice tone="info" message={state.notice} />
    {operation?.unknown ? <div className="grid gap-2">
      <ClientNotice tone="warning" message="原操作结果待确认，未自动重试" />
      <button type="button" className={compactGhostButtonClass} disabled={!state.connected || pending} onClick={() => void owner.recover()}>查询原操作</button>
    </div> : null}
    {state.error || state.needsReadback ? <button type="button" className={compactGhostButtonClass} disabled={!state.connected || state.loading} onClick={() => void owner.refresh()}>刷新状态</button> : null}
    {!status ? <span className="text-body-sm text-ink-muted" role="status">{state.loading ? "正在读取连接设置…" : "连接设置不可用"}</span> : null}
    <SettingsGroup title="设备连接">
      <SettingsToggleField label="允许设备连接" checked={draft?.enabled ?? status?.enabled ?? false} disabled={unavailable || pending}
        onChange={enabled => { void owner.setEnabled(enabled); }} />
      {status ? <div className="text-body-sm text-ink-secondary" role="status">{status.listener_state === "listening" ? "后端接入已开启" : status.listener_state === "starting" ? "接入正在启动…" : status.listener_state === "error" ? "后端接入异常" : "设备接入已关闭"}</div> : null}
      <ClientNotice tone="error" message={status?.error ?? ""} />
      {!deviceFirst && networkFields}
    </SettingsGroup>
    <ClientNotice tone="error" message={state.pairingError} />
    <RemotePairingPanel pairing={state.pairing} remainingMs={state.pairing ? Math.max(0, Date.parse(state.pairing.expires_at) - now) : 0}
      disabled={unavailable || pending || dirty || state.pairingPending || status?.listener_state !== "listening"}
      onCreate={() => void owner.createPairing()} onDismiss={owner.clearPairing} />
    <RemoteDeviceList devices={status?.devices ?? []} currentDeviceId={status?.current_device_id ?? null}
      disabled={unavailable || pending} onRevoke={owner.requestRevoke} />
    {deviceFirst && <details className="mobile-settings-disclosure">
      <summary>网络设置{dirty && "（未保存）"}</summary>
      <div className="mobile-network-fields">{networkFields}</div>
    </details>}
    <ClientConfirmDialog open={Boolean(confirmation)} title={confirmationTitle} description={confirmationDescription}
      confirmLabel={confirmation?.intent.kind === "revoke" ? "撤销设备" : "确认更改"} busyLabel="正在提交…"
      busy={pending} confirmDisabled={Boolean(operation?.unknown)} error={state.error} leading={confirmationLeading}
      onClose={owner.dismissConfirmation} onConfirm={() => void owner.confirm()} />
  </div>;
}
