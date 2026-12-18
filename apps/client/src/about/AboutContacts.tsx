import React, { useState } from "react";
import { Envelope, GithubLogo, QrCode } from "@phosphor-icons/react";
import { Dialog } from "@base-ui/react/dialog";
import { DialogFrame } from "@yinfengwindy/shiori-sdk/host-internal";
import { SettingsGroup } from "@yinfengwindy/shiori-sdk";
import { useClientHost } from "../platform/ClientHost";
import { useCopyText } from "../shared/useCopyText";
import { useClientOverlay } from "../navigation/ClientNavigation";
import { AboutLink } from "./AboutLink";

const linkClass = "break-all text-body-sm text-accent-text underline-offset-4 hover:underline";
const qqGroupNumber = "1129810364";
const qqGroupQrUrl = new URL("../../../../assets/readme/shiori-qq-group-qr.png", import.meta.url).href;

/** Existing author and community contacts, including the same QQ QR asset on each client. */
export function AboutContacts() {
  const host = useClientHost();
  const { copied, copy } = useCopyText(host.reportError);
  const [qrOpen, setQrOpen] = useState(false);
  useClientOverlay(qrOpen, { dismiss: () => setQrOpen(false) });
  return <SettingsGroup title="联系"><dl className="m-0 grid">
    <div className="grid gap-1 border-b border-line-soft py-4 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-center">
      <dt className="flex items-center gap-2 text-body-sm text-ink-secondary"><GithubLogo size={16} aria-hidden="true" />GitHub</dt>
      <dd className="m-0 min-w-0"><AboutLink href="https://github.com/YinFengWindy/Shiori-Agent" className={linkClass}>YinFengWindy/Shiori-Agent</AboutLink></dd>
    </div>
    <div className="grid gap-1 border-b border-line-soft py-4 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-center">
      <dt className="flex items-center gap-2 text-body-sm text-ink-secondary"><QrCode size={16} aria-hidden="true" />QQ 群</dt>
      <dd className="m-0 min-w-0">
        <Dialog.Root open={qrOpen} onOpenChange={setQrOpen}>
          <Dialog.Trigger className={linkClass} onClick={() => void copy(qqGroupNumber)}>{qqGroupNumber}</Dialog.Trigger>
          <DialogFrame title="QQ 群" closeLabel="关闭群二维码" bodyClassName="grid justify-items-center gap-3">
            <img src={qqGroupQrUrl} width={1284} height={2280} alt="Shiori-Agent交流群二维码，群号 1129810364" className="max-h-[60dvh] w-auto max-w-full rounded-md border border-line-soft bg-surface object-contain" />
            <span role="status" className="text-body-sm text-success-text">{copied ? "群号已复制" : ""}</span>
          </DialogFrame>
        </Dialog.Root>
      </dd>
    </div>
    <div className="grid gap-1 py-4 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-center">
      <dt className="flex items-center gap-2 text-body-sm text-ink-secondary"><Envelope size={16} aria-hidden="true" />联系作者</dt>
      <dd className="m-0 min-w-0"><AboutLink href="mailto:3174898512@qq.com" className={linkClass}>3174898512@qq.com</AboutLink></dd>
    </div>
  </dl></SettingsGroup>;
}
