import React from "react";
import { Check, Copy, QrCode } from "@phosphor-icons/react";
import { compactGhostButtonClass, SettingsGroup } from "@yinfengwindy/shiori-sdk";
import type { ClientRemotePairing } from "../api/responses.generated";
import { useClientHost } from "../platform/ClientHost";
import { useCopyText } from "../shared/useCopyText";
import { compactPrimaryButtonClass } from "../shared/styles";

/** Render the creator's temporary ticket without persisting or routing its secret. */
export function RemotePairingPanel({ pairing, remainingMs, disabled, onCreate, onDismiss }: {
  pairing: ClientRemotePairing | null; remainingMs: number; disabled: boolean;
  onCreate(): void; onDismiss(): void;
}) {
  const host = useClientHost();
  const { copy, copied } = useCopyText(host.reportError);
  const seconds = Math.ceil(remainingMs / 1000);
  return <SettingsGroup title="配对设备">
    <div className="grid justify-items-start gap-4 py-5">
      {pairing ? <div className="grid justify-items-start gap-3">
        <img className="h-48 w-48 rounded-md" src={pairing.qr_data_url} alt="设备配对二维码" />
        <span className="text-body-sm tabular-nums text-ink-muted" role="timer" aria-label="配对剩余时间">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={compactGhostButtonClass} onClick={() => void copy(pairing.pairing_url)}>
            {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copied ? "已复制" : "复制配对链接"}
          </button>
          <button type="button" className={compactGhostButtonClass} onClick={onDismiss}>收起二维码</button>
        </div>
      </div> : null}
      <button type="button" className={compactPrimaryButtonClass} disabled={disabled} onClick={onCreate}>
        <QrCode className="h-4 w-4" aria-hidden="true" />{pairing ? "重新生成二维码" : "生成配对二维码"}
      </button>
    </div>
  </SettingsGroup>;
}
