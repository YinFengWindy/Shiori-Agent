import { CredentialInput, settingsInputClass, SettingsField, Select } from "@yinfengwindy/shiori-sdk";
import type { OAuthClient } from "./types";

const defaultClient: OAuthClient = { client_id: null, client_secret: null, auth_method: "none", redirect_port: 43819 };

/** Edit the server's manual client registration and its loopback callback. */
export function OAuthClientEditor({ value, onChange }: { value: OAuthClient | null; onChange: (value: OAuthClient | null) => void }) {
  const update = (patch: Partial<OAuthClient>) => onChange({ ...defaultClient, ...value, ...patch });
  return <>
    <SettingsField label="OAuth 客户端"><Select aria-label="OAuth 客户端" value={value ? "manual" : "auto"} options={[{ value: "auto", label: "自动注册" }, { value: "manual", label: "手动配置" }]} onValueChange={next => onChange(next === "manual" ? value ?? defaultClient : null)} /></SettingsField>
    {value ? <>
      <SettingsField label="Client ID"><input aria-label="Client ID" autoComplete="off" className={settingsInputClass} value={value.client_id ?? ""} onChange={(event) => update({ client_id: event.target.value || null })} /></SettingsField>
      <SettingsField label="Client secret"><CredentialInput aria-label="Client secret" value={value.client_secret ?? ""} onChange={(event) => update({ client_secret: event.target.value || null })} /></SettingsField>
      <SettingsField label="客户端认证"><Select aria-label="客户端认证" value={value.auth_method} options={[{ value: "none", label: "none" }, { value: "client_secret_basic", label: "client_secret_basic" }, { value: "client_secret_post", label: "client_secret_post" }]} onValueChange={(next) => update({ auth_method: next === "client_secret_basic" || next === "client_secret_post" ? next : "none" })} /></SettingsField>
      <SettingsField label="回调端口"><input aria-label="回调端口" type="number" min={1024} max={65535} required className={settingsInputClass} value={value.redirect_port} onChange={(event) => update({ redirect_port: Number(event.target.value) })} /></SettingsField>
      <SettingsField label="回调地址"><span className="break-all text-body-sm text-ink-muted">http://127.0.0.1:{value.redirect_port}/callback</span></SettingsField>
    </> : null}
  </>;
}
