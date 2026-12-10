import { rpcMethods } from "../rpcMethods.generated";
import { useEffect, useId, useState } from "react";
import { CredentialInput, inputClass, useAccountAction, type PluginAccountDetailComponentProps } from "@yinfengwindy/shiori-sdk";

type Detail = { app_id: string; connected: boolean; identity: string; bot_id: string; bot_name: string };
type Targets = { coverage: "observed_c2c_only"; targets: Array<{ chat_id: string; user_openid: string }> };

/** QQBot-owned application credentials, C2C targets, and connection commands. */
export function QQBotAccountDetail(props: PluginAccountDetailComponentProps) {
  return <AccountForm key={JSON.stringify([props.roleId, props.account?.id])} {...props} />;
}

function AccountForm({ account, roleId, onChanged, client, host }: PluginAccountDetailComponentProps) {
  const accountId = account?.id;
  const [appId, setAppId] = useState(account?.platformAccountId ?? "");
  const [secretDraft, setSecretDraft] = useState<string | null>(null);
  const secretId = useId();
  const [detail, setDetail] = useState<(Detail & { client_secret: string }) | null>(null);
  const secret = secretDraft ?? detail?.client_secret ?? "";
  const [targets, setTargets] = useState<Targets | null>(null);
  const { pending, busy, error, errorDetail, reportError, run } = useAccountAction(onChanged);

  useEffect(() => {
    if (!accountId) return;
    let active = true;
    void Promise.all([
      client.call<Detail>(rpcMethods["account.detail"], { account_id: accountId }),
      client.call<{ client_secret: string }>(rpcMethods["account.credential"], { account_id: accountId, role_id: roleId }),
      client.call<Targets>(rpcMethods["account.targets"], { account_id: accountId }),
    ]).then(([nextDetail, credential, nextTargets]) => {
      if (active) { setDetail({ ...nextDetail, client_secret: credential.client_secret }); setTargets(nextTargets); setAppId(nextDetail.app_id); }
    }).catch(() => { if (active) reportError("无法读取所选账号信息", "账号信息加载失败"); });
    return () => { active = false; };
  }, [accountId, roleId, client, reportError]);

  const save = () => run("connect", async () => {
    const result = await client.call<{ account_id: string }>(rpcMethods["account.save"], {
      app_id: appId.trim(), role_id: roleId,
      ...(secret !== detail?.client_secret ? { client_secret: secret.trim() } : {}),
    });
    setDetail(current => current ? { ...current, connected: true, client_secret: secret.trim() } : current);
    setSecretDraft(null);
    return result.account_id;
  });

  const disconnect = () => run("disconnect", async () => {
    if (!account) return undefined;
    await client.call(rpcMethods["account.disconnect"], { account_id: account.id });
    setDetail((current) => current ? { ...current, connected: false } : current);
    return undefined;
  });

  return <div className="grid gap-4 text-body-sm">
    <host.ui.AccountStatusCard account={account} pending={pending}
      action={account && detail?.connected
        ? { kind: "disconnect", onClick: () => void disconnect() }
        : { kind: "connect", onClick: () => void save(), disabled: !appId.trim() || !secret.trim() }}>
      <host.ui.Reveal show={Boolean(error)} className="pt-3"><host.ui.InlineError message={error} detail={errorDetail} /></host.ui.Reveal>
    </host.ui.AccountStatusCard>
    <p className="m-0 font-medium text-ink">QQ 官方机器人应用</p>
    <label className="grid gap-2 text-ink-secondary">App ID
      <input className={inputClass} value={appId} disabled={busy || Boolean(account)} onChange={(event) => setAppId(event.target.value)} autoComplete="off" />
    </label>
    <div className="grid gap-2 text-ink-secondary">
      <label htmlFor={secretId}>App Secret</label>
      <CredentialInput id={secretId} value={secret} disabled={busy || Boolean(account && !detail)}
        onChange={event => setSecretDraft(event.target.value)} autoComplete="new-password" />
    </div>
    {account ? <section className="grid gap-2 border-t border-line-soft pt-4" aria-label="已交互 C2C 用户">
      <h3 className="m-0 text-body font-medium text-ink">已交互 C2C 用户</h3>
      <p className="m-0 text-ink-muted">仅包含此应用已处理消息的用户 OpenID</p>
      {targets?.targets.length ? <ul className="m-0 grid list-none gap-1 p-0">{targets.targets.map((target) => <li key={target.chat_id} className="break-all font-mono text-ink-secondary">{target.user_openid}</li>)}</ul> : <p className="m-0 text-ink-muted">暂无目标</p>}
    </section> : null}
  </div>;
}
