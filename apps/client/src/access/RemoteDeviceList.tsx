import React, { useId, useState } from "react";
import { SettingsGroup } from "@yinfengwindy/shiori-sdk";
import type { ClientDevice } from "../api/responses.generated";
import { formatTimestamp } from "../shared/format";
import { compactDangerGhostButtonClass } from "../shared/styles";
import { SettingsDisclosure, SettingsDisclosureToggle } from "../settings/SettingsDisclosure";

function RemoteDeviceItem({ device, current, disabled, onRevoke }: {
  device: ClientDevice; current: boolean; disabled: boolean; onRevoke(device: ClientDevice): void;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  return <li className="grid gap-3 border-b border-line-soft py-4 last:border-b-0">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="grid min-w-0 gap-1">
        <span className="break-words text-body font-medium text-ink">{device.name}{current ? "（当前设备）" : ""}</span>
        <span className="text-caption text-ink-muted">{device.platform} · {device.online ? "在线" : "离线"}</span>
      </div>
      <SettingsDisclosureToggle open={expanded} controls={detailsId} onToggle={() => setExpanded(!expanded)}>设备详情</SettingsDisclosureToggle>
    </div>
    <SettingsDisclosure open={expanded} id={detailsId}>
      <div className="flex flex-wrap items-end justify-between gap-3 pb-1">
        <div className="grid gap-1 text-caption text-ink-muted">
          <span>配对于 {formatTimestamp(device.created_at)}</span>
          <span>有效期至 {formatTimestamp(device.expires_at)}</span>
          {device.last_seen_at ? <span>最近连接 {formatTimestamp(device.last_seen_at)}</span> : null}
        </div>
        <button type="button" className={compactDangerGhostButtonClass} disabled={disabled} aria-label={`撤销 ${device.name}`} onClick={() => onRevoke(device)}>撤销</button>
      </div>
    </SettingsDisclosure>
  </li>;
}

/** Device IDs are durable revocation targets; online remains an observed state. */
export function RemoteDeviceList({ devices, currentDeviceId, disabled, onRevoke }: {
  devices: readonly ClientDevice[]; currentDeviceId: string | null; disabled: boolean;
  onRevoke(device: ClientDevice): void;
}) {
  return <SettingsGroup title="已配对设备"><div>
    {devices.length ? <ul className="m-0 grid list-none p-0">
      {devices.map(device => <RemoteDeviceItem key={device.id} device={device} current={device.id === currentDeviceId} disabled={disabled} onRevoke={onRevoke} />)}
    </ul> : <div className="py-5 text-body-sm text-ink-muted">暂无已配对设备</div>}
  </div></SettingsGroup>;
}
