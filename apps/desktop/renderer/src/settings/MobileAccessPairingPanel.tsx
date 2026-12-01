import { CheckIcon, CopyIcon, QrCodeIcon } from "@phosphor-icons/react";
import { compactGhostButtonClass, SettingsGroup } from "@yinfengwindy/shiori-sdk";
import type { RemotePairing } from "../../../src/remoteAccessContract";
import { compactPrimaryButtonClass } from "../shared/styles";
import { useCopyText } from "../shared/useCopyText";

/** Displays an in-memory, expiring invitation without persisting its secret. */
export function MobileAccessPairingPanel({ pairing, remainingMs, disabled, onCreate, onDismiss }: {
  pairing: RemotePairing | null;
  remainingMs: number;
  disabled: boolean;
  onCreate: () => void;
  onDismiss: () => void;
}) {
  const { copy, copied } = useCopyText();
  const seconds = Math.ceil(remainingMs / 1000);
  return <SettingsGroup title="配对手机">
    <div className="grid justify-items-start gap-4 py-5">
    {pairing ? <div className="grid justify-items-start gap-3">
      <img className="h-48 w-48 rounded-md" src={pairing.qr_data_url} alt="手机配对二维码" />
      <span className="text-body-sm tabular-nums text-ink-muted" role="timer" aria-label="配对剩余时间">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={compactGhostButtonClass} onClick={() => void copy(pairing.pairing_url)}>
          {copied ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}{copied ? "已复制" : "复制配对链接"}
        </button>
        <button type="button" className={compactGhostButtonClass} onClick={onDismiss}>收起二维码</button>
      </div>
    </div> : null}
    <button type="button" className={compactPrimaryButtonClass} disabled={disabled} onClick={onCreate}>
      <QrCodeIcon className="h-4 w-4" aria-hidden="true" />{pairing ? "重新生成二维码" : "生成配对二维码"}
    </button>
    </div>
  </SettingsGroup>;
}
