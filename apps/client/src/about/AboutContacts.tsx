import React, { useId, useState } from "react";
import { Check, Copy, Envelope, GithubLogo, QrCode } from "@phosphor-icons/react";
import { SettingsGroup } from "@yinfengwindy/shiori-sdk";
import { useClientHost } from "../platform/ClientHost";
import { useCopyText } from "../shared/useCopyText";
import { compactTextButtonClass } from "../shared/styles";
import { AboutLink } from "./AboutLink";

const linkClass = "break-all text-body-sm text-accent-text underline-offset-4 hover:underline";
const qqGroupNumber = "1129810364";
const qqGroupQrUrl = new URL("../../../../assets/readme/shiori-qq-group-qr.png", import.meta.url).href;

/** Existing author and community contacts, including the same QQ QR asset on each client. */
export function AboutContacts() {
  const host = useClientHost();
  const { copied, copy } = useCopyText(host.reportError);
  const [qrOpen, setQrOpen] = useState(false), qrId = useId();
  return <SettingsGroup title="联系"><dl className="m-0 grid">
    <div className="grid gap-1 border-b border-line-soft py-4 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-center">
      <dt className="flex items-center gap-2 text-body-sm text-ink-secondary"><GithubLogo size={16} aria-hidden="true" />GitHub</dt>
      <dd className="m-0 min-w-0"><AboutLink href="https://github.com/YinFengWindy/Shiori-Agent" className={linkClass}>YinFengWindy/Shiori-Agent</AboutLink></dd>
    </div>
    <div className="grid gap-1 border-b border-line-soft py-4 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-start">
      <dt className="flex h-9 items-center gap-2 text-body-sm text-ink-secondary"><QrCode size={16} aria-hidden="true" />QQ 群</dt>
      <dd className="m-0 grid min-w-0 justify-items-start gap-3">
        <div className="flex flex-wrap items-center gap-1">
          <span className="px-1 font-mono text-body-sm tabular-nums text-ink">{qqGroupNumber}</span>
          <button type="button" className={compactTextButtonClass} onClick={() => void copy(qqGroupNumber)}>
            {copied ? <Check size={16} weight="bold" className="text-success-text" aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}{copied ? "已复制" : "复制"}
          </button>
          <button type="button" className={compactTextButtonClass} aria-expanded={qrOpen} aria-controls={qrOpen ? qrId : undefined} onClick={() => setQrOpen(open => !open)}><QrCode size={16} aria-hidden="true" />二维码</button>
        </div>
        {qrOpen ? <img id={qrId} src={qqGroupQrUrl} width={1284} height={2280} alt="Shiori-Agent交流群二维码，群号 1129810364" className="h-auto w-56 rounded-md border border-line-soft bg-surface" /> : null}
      </dd>
    </div>
    <div className="grid gap-1 py-4 sm:grid-cols-[140px_minmax(0,1fr)] sm:items-center">
      <dt className="flex items-center gap-2 text-body-sm text-ink-secondary"><Envelope size={16} aria-hidden="true" />联系作者</dt>
      <dd className="m-0 min-w-0"><AboutLink href="mailto:3174898512@qq.com" className={linkClass}>3174898512@qq.com</AboutLink></dd>
    </div>
  </dl></SettingsGroup>;
}
