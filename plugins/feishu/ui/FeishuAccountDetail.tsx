import { rpcMethods } from "../rpcMethods.generated";
import { useEffect, useId, useState } from "react";
import { CredentialInput, inputClass, Select, useAccountAction, type PluginAccountDetailComponentProps } from "@yinfengwindy/shiori-sdk";

type FeishuDomain = "feishu" | "lark";
type FeishuProfile = { identity: { open_id?: string }; targets: Array<{ chat_id: string; open_id: string }> };

/** Splits an account's `<domain>:<app_id>` platform reference. */
function parseRef(ref: string | undefined): { domain: FeishuDomain; appId: string } | null {
  const [domain, ...rest] = (ref ?? "").split(":");
  return (domain === "feishu" || domain === "lark") && rest.length ? { domain, appId: rest.join(":") } : null;
}

/** Plugin-owned credentials and observed private targets in the shared account detail. */
export function FeishuAccountDetail(props: PluginAccountDetailComponentProps) {
  return <AccountForm key={JSON.stringify([props.roleId, props.account?.id])} {...props} />;
}

function AccountForm({ account, roleId, onChanged, client, host }: PluginAccountDetailComponentProps) {
  const accountRef = account?.platformAccountId;
  const saved = parseRef(accountRef);
  const [domain, setDomain] = useState<FeishuDomain>(saved?.domain ?? "feishu");
  const [appId, setAppId] = useState(saved?.appId ?? "");
  const [secret, setSecret] = useState("");
  const secretId = useId();
  const [savedSecret, setSavedSecret] = useState<string | null>(null);
  const [profile, setProfile] = useState<FeishuProfile | null>(null);
  const { pending, busy, error, errorDetail, reportError, run } = useAccountAction(onChanged);

  const accountId = account?.id;
  useEffect(() => {
    if (!accountRef || !accountId) return;
    let active = true;
    void client.call<{ app_secret: string }>(rpcMethods["account.credential"], { account_id: accountId, role_id: roleId })
      .then(({ app_secret }) => { if (active) { setSecret(app_secret); setSavedSecret(app_secret); } })
      .catch(() => { if (active) reportError("无法读取所选账号的 App Secret", "账号信息加载失败"); });
    void client.call<FeishuProfile>(rpcMethods["accounts.profile"], { ref: accountRef })
      .then((result) => { if (active) setProfile(result); })
      .catch((failure) => { if (active) reportError(failure, "账号信息加载失败"); });
    return () => { active = false; };
  }, [accountId, accountRef, roleId, client, reportError]);

  // Connecting saves the app; a saved app reconnects with its kept secret unless a new one is typed.
  async function save() {
    if (!appId.trim()) return;
    const ok = await run("connect", async () => {
      const result = await client.call<{ account_id: string }>(rpcMethods["accounts.save"], {
        role_id: roleId, domain, app_id: appId.trim(), ...(secret !== savedSecret ? { app_secret: secret.trim() } : {}),
      });
      return result.account_id;
    });
    if (ok && account) setSavedSecret(secret);
    if (ok && !account) setSecret("");
  }

  async function disconnect() {
    if (!account) return;
    await run("disconnect", async () => {
      await client.call(rpcMethods["accounts.disconnect"], { account_id: account.id, role_id: roleId });
      return account.id;
    });
  }

  const connected = account?.connection === "online" || account?.connection === "connecting";
  const loginError = account?.connection === "login_required" ? account.error : "";
  return <div className="grid gap-4">
    <host.ui.AccountStatusCard account={account} pending={pending}
      action={account && connected
        ? { kind: "disconnect", onClick: () => void disconnect() }
        : { kind: "connect", onClick: () => void save(), disabled: !appId.trim() || !secret.trim() }}>
      <host.ui.Reveal show={Boolean(error || loginError)} className="grid gap-2 pt-3">
        {error ? <host.ui.InlineError message={error} detail={errorDetail} /> : null}
        {loginError ? <host.ui.InlineError message={loginError} /> : null}
      </host.ui.Reveal>
    </host.ui.AccountStatusCard>
    <label className="grid gap-2 text-body-sm text-ink-secondary">区域
      <Select aria-label="区域" value={domain} disabled={busy || Boolean(account)} options={[
        { value: "feishu", label: "飞书" }, { value: "lark", label: "Lark" },
      ]} onValueChange={(value) => setDomain(value === "lark" ? "lark" : "feishu")} />
    </label>
    <label className="grid gap-2 text-body-sm text-ink-secondary">App ID
      <input className={inputClass} value={appId} disabled={busy || Boolean(account)} onChange={(event) => setAppId(event.target.value)} autoComplete="off" />
    </label>
    <div className="grid gap-2 text-body-sm text-ink-secondary">
      <label htmlFor={secretId}>App Secret</label>
      <CredentialInput id={secretId} value={secret} disabled={busy || Boolean(account && savedSecret === null)}
        onChange={event => setSecret(event.target.value)} autoComplete="new-password" />
    </div>
    {profile?.identity.open_id ? <p className="m-0 break-all text-body-sm text-ink-muted">机器人 open_id（本应用） · {profile.identity.open_id}</p> : null}
    {profile?.targets.length ? <div className="grid gap-2 border-t border-line-soft pt-4 text-body-sm">
      <h3 className="m-0 font-medium text-ink">已交互私聊（本应用）</h3>
      <ul className="m-0 grid gap-1 p-0 text-ink-muted">{profile.targets.map((target) => <li key={target.chat_id} className="list-none break-all">{target.chat_id} · {target.open_id}</li>)}</ul>
    </div> : null}
  </div>;
}
