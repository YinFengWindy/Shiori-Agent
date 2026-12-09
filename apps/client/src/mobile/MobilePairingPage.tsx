import React from "react";
import { inputClass } from "@yinfengwindy/shiori-sdk";
import { MobileButton, MobileChibi } from "./MobileUI";

/** Completes device pairing on the selected instance, after the native login screen. */
export function MobilePairingPage({ host, hasTicket, name, busy, onName, onLogin, onChooseInstance }: {
  host: string;
  hasTicket: boolean;
  name: string;
  busy: boolean;
  onName(value: string): void;
  onLogin(): void;
  onChooseInstance(): void;
}) {
  return <section className="mobile-pairing-page">
    <form onSubmit={event => { event.preventDefault(); if (hasTicket && !busy) onLogin(); }}>
      <MobileChibi name="chat" size={64} />
      <h1>登录 Shiori</h1>
      <p className="mobile-pairing-host">{host}</p>
      {hasTicket ? <>
        <label>设备名称<input className={inputClass} value={name} maxLength={80} required onChange={event => onName(event.target.value)} /></label>
        <MobileButton type="submit" loading={busy}>登录此设备</MobileButton>
      </> : <p>在电脑端打开「连接与设备」，生成配对二维码。</p>}
      <MobileButton type="button" variant="paper" disabled={busy} onClick={onChooseInstance}>{hasTicket ? "选择其他登录方式" : "返回登录"}</MobileButton>
    </form>
  </section>;
}
