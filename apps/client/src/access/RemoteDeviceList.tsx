import React from "react";
import { SettingsGroup } from "@yinfengwindy/shiori-sdk";
import type { ClientDevice } from "../api/responses.generated";
import { formatTimestamp } from "../shared/format";
import { compactDangerGhostButtonClass } from "../shared/styles";

/** Device IDs are durable revocation targets; online remains an observed state. */
export function RemoteDeviceList({ devices, currentDeviceId, disabled, onRevoke }: {
  devices: readonly ClientDevice[]; currentDeviceId: string | null; disabled: boolean;
  onRevoke(device: ClientDevice): void;
}) {
  return <SettingsGroup title="已配对设备"><div className="py-5">
    {devices.length ? <ul className="m-0 grid list-none gap-4 p-0">
      {devices.map(device => <li key={device.id} className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-1">
          <span className="break-words text-body font-medium text-ink">{device.name}{device.id === currentDeviceId ? "（当前设备）" : ""}</span>
          <span className="text-caption text-ink-muted">{device.platform} · {device.online ? "在线" : "离线"}</span>
          <span className="text-caption text-ink-muted">配对于 {formatTimestamp(device.created_at)}</span>
          <span className="text-caption text-ink-muted">有效期至 {formatTimestamp(device.expires_at)}</span>
          {device.last_seen_at ? <span className="text-caption text-ink-muted">最近连接 {formatTimestamp(device.last_seen_at)}</span> : null}
        </div>
        <button type="button" className={compactDangerGhostButtonClass} disabled={disabled} aria-label={`撤销 ${device.name}`} onClick={() => onRevoke(device)}>撤销</button>
      </li>)}
    </ul> : <span className="text-body-sm text-ink-muted">暂无已配对设备</span>}
  </div></SettingsGroup>;
}
