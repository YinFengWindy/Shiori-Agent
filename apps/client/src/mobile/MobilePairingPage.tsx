import React from "react";
import { ClientNotice } from "../feedback/ClientNotice";
import { MobileButton, MobileChibi, MobileField } from "./MobileUI";

/** Authorizes this phone on the computer selected in the native connection screen. */
export function MobilePairingPage({ host, hasTicket, name, busy, error, onName, onLogin, onChooseInstance }: {
  host: string;
  hasTicket: boolean;
  name: string;
  busy: boolean;
  error: string;
  onName(value: string): void;
  onLogin(): void;
  onChooseInstance(): void;
}) {
  return <section className="mobile-pairing-page">
    <header className="mobile-chat-home-header">
      <h1>{hasTicket ? "确认配对" : "配对这台手机"}</h1>
      <MobileChibi name="chat" size={44} />
    </header>
    <div className="mobile-pairing-content">
      <p className="mobile-pairing-host">电脑地址 <strong>{host}</strong></p>
      <ClientNotice tone="error" message={error} action={hasTicket ? { label: "重新扫码", busy, run: onChooseInstance } : undefined} />
      {hasTicket ? <form onSubmit={event => {
        event.preventDefault();
        if (!busy && name.trim()) onLogin();
      }}>
        <fieldset disabled={busy}>
          <MobileField label="设备名称" value={name} onChange={onName} maxLength={80} required />
        </fieldset>
        <MobileButton type="submit" loading={busy} disabled={!name.trim()}>{busy ? "正在配对…" : "配对并连接"}</MobileButton>
      </form> : <>
        <p>在电脑端打开「设置 → 手机连接」，生成配对二维码。</p>
        <MobileButton type="button" onClick={onChooseInstance}>去扫码或输入链接</MobileButton>
      </>}
    </div>
  </section>;
}
