import { useState } from "react";
import { ArrowClockwiseIcon } from "@phosphor-icons/react";
import { compactGhostButtonClass, SettingsField, SettingsGroup, SettingsToggleField, settingsGroupStackClass, settingsInputClass } from "@yinfengwindy/shiori-sdk";
import type { RemoteAccessConfiguration, RemoteDevice } from "../../../src/remoteAccessContract";
import { InlineError } from "../shared/feedback/InlineError";
import { formatTimestamp } from "../shared/format";
import { confirmPersonaLines } from "../shared/mascot/mascotLines";
import { compactDangerGhostButtonClass, compactPrimaryButtonClass } from "../shared/styles";
import { ConfirmDialog } from "../shared/ui/ConfirmDialog";
import { MobileAccessPairingPanel } from "./MobileAccessPairingPanel";
import { useMobileAccess } from "./useMobileAccess";

/** Windows-only controls for the public entry and the owner's paired phones. */
export function MobileAccessSettingsSection() {
  const access = useMobileAccess();
  const [draft, setDraft] = useState<{ origin: string; port: string } | null>(null);
  const [pendingDevice, setPendingDevice] = useState<RemoteDevice | null>(null);
  const [pendingConfiguration, setPendingConfiguration] = useState<RemoteAccessConfiguration | null>(null);
  const status = access.status;
  const origin = draft?.origin ?? status?.public_origin ?? "";
  const port = draft?.port ?? String(status?.port ?? 18765);
  const dirty = Boolean(status && (origin !== status.public_origin || port !== String(status.port)));
  const apply = async (configuration: RemoteAccessConfiguration) => {
    if (await access.configure(configuration)) {
      setDraft(null);
      setPendingConfiguration(null);
    }
  };
  const configure = (configuration: RemoteAccessConfiguration) => {
    if (status?.devices.length && configuration.public_origin !== status.public_origin) setPendingConfiguration(configuration);
    else void apply(configuration);
  };
  const disabled = access.busy || !status;
  return <div className={settingsGroupStackClass}>
    {access.error ? <InlineError message={access.error} actions={<button type="button" className={compactGhostButtonClass} disabled={access.busy} onClick={() => void access.refresh()}>刷新状态</button>} /> : null}
    {!status ? <span className="text-body-sm text-ink-muted" role="status">{access.loading ? "正在读取连接设置…" : "连接设置不可用"}</span> : null}
    <SettingsGroup title="手机连接">
      <SettingsToggleField label="允许手机连接" checked={status?.enabled ?? false} disabled={disabled}
        onChange={(enabled) => configure({ enabled, public_origin: enabled ? origin.trim() : status?.public_origin ?? "", port: enabled ? Number(port) : status?.port ?? 18765 })} />
      <form onSubmit={(event) => { event.preventDefault(); configure({ enabled: status?.enabled ?? false, public_origin: origin.trim(), port: Number(port) }); }}>
        <fieldset disabled={disabled} className="grid min-w-0 gap-4 border-0 p-0">
          <SettingsField label="外网地址">
            <input aria-label="外网地址" className={settingsInputClass} type="url" placeholder="https://shiori.example.com" autoComplete="off" spellCheck={false}
              value={origin} onChange={(event) => setDraft({ origin: event.target.value, port })} />
          </SettingsField>
          <SettingsField label="本机接入端口">
            <input aria-label="本机接入端口" className={settingsInputClass} type="number" min={1024} max={65535} step={1} required
              value={port} onChange={(event) => setDraft({ origin, port: event.target.value })} />
          </SettingsField>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className={compactPrimaryButtonClass} disabled={!dirty}>保存地址</button>
            {dirty ? <button type="button" className={compactGhostButtonClass} onClick={() => setDraft(null)}>还原</button> : null}
          </div>
        </fieldset>
      </form>
      {status ? <div className="grid gap-2 text-body-sm text-ink-secondary">
        <div role="status">{status.listener_state === "listening" ? "本机接入已开启" : status.listener_state === "error" ? "本机接入异常" : "手机接入已关闭"}</div>
        <SettingsField label="Tunnel 本机目标"><output className="select-all break-all font-mono">{status.local_url}</output></SettingsField>
      </div> : null}
      {status?.error ? <InlineError message={status.error} /> : null}
      <div className="grid gap-3 pb-5">
        <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={compactGhostButtonClass} disabled={disabled || dirty || status?.listener_state !== "listening"} onClick={() => void access.checkConnection()}>
          <ArrowClockwiseIcon className="h-4 w-4" aria-hidden="true" />检查外网连接
        </button>
        {access.check?.ok ? <span className="text-body-sm text-success-text" role="status">{access.check.message}</span> : null}
        </div>
        {access.check && !access.check.ok ? <InlineError message={access.check.message} /> : null}
      </div>
    </SettingsGroup>
    <MobileAccessPairingPanel pairing={access.pairing} remainingMs={access.remainingMs}
      disabled={disabled || dirty || status?.listener_state !== "listening"}
      onCreate={() => void access.createPairing()} onDismiss={access.clearPairing} />
    <SettingsGroup title="已配对设备">
      <div className="py-5">
      {status?.devices.length ? <ul className="m-0 grid list-none gap-4 p-0">
        {status.devices.map((device) => <li key={device.id} className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid min-w-0 gap-1">
            <span className="break-words text-body font-medium text-ink">{device.name}</span>
            <span className="text-caption text-ink-muted">Android · 有效期至 {formatTimestamp(device.expires_at)}</span>
            {device.last_seen_at ? <span className="text-caption text-ink-muted">最近连接 {formatTimestamp(device.last_seen_at)}</span> : null}
          </div>
          <button type="button" className={compactDangerGhostButtonClass} disabled={disabled} aria-label={`撤销 ${device.name}`} onClick={() => setPendingDevice(device)}>撤销</button>
        </li>)}
      </ul> : <span className="text-body-sm text-ink-muted">暂无已配对设备</span>}
      </div>
    </SettingsGroup>
    <ConfirmDialog open={Boolean(pendingDevice)} title="撤销设备" persona={confirmPersonaLines.destructive}
      description={pendingDevice ? `${pendingDevice.name} 将立即断开，再次连接需要重新配对。` : ""}
      confirmLabel="撤销设备" busy={access.busy} error={access.error} onClose={() => setPendingDevice(null)}
      onConfirm={async () => { if (pendingDevice && await access.revoke(pendingDevice.id)) setPendingDevice(null); }} />
    <ConfirmDialog open={Boolean(pendingConfiguration)} title="更改外网地址" persona={confirmPersonaLines.confirm}
      description="已有手机的连接凭据会失效，需要在新地址重新配对。" confirmLabel="更改地址" busy={access.busy} error={access.error}
      onClose={() => setPendingConfiguration(null)} onConfirm={async () => { if (pendingConfiguration) await apply(pendingConfiguration); }} />
  </div>;
}
