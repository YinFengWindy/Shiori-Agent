import { rpcMethods } from "../rpcMethods.generated";
import { useEffect, useId, useState } from "react";
import { RoutineConfiguration } from "./RoutineConfiguration";
import { CredentialInput, inputClass, useAccountAction, type PluginAccountDetailComponentProps } from "@yinfengwindy/shiori-sdk";

type ConnectionDetail = {
  webhook_url: string;
  enabled: boolean;
  max_messages: number;
  client_path: string;
  connection_file: string;
  routine_config: string;
};

/** Isolate drafts when the account page switches between roles. */
export function GrokAccountDetail(props: PluginAccountDetailComponentProps) {
  return <ConnectionLoader key={JSON.stringify([props.roleId, props.account?.id])} {...props} />;
}

function ConnectionLoader(props: PluginAccountDetailComponentProps) {
  const { account, roleId, client, host } = props;
  const [detail, setDetail] = useState<(ConnectionDetail & { webhook_key: string }) | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const accountId = account?.id;
  const connection = account?.connection;
  useEffect(() => {
    if (!accountId) return;
    let active = true;
    async function refresh() {
      try {
        const [settings, credential] = await Promise.all([
          client.call<ConnectionDetail>(rpcMethods["account.detail"], { account_id: accountId }),
          client.call<{ webhook_key: string }>(rpcMethods["account.credential"], { account_id: accountId, role_id: roleId }),
        ]);
        if (active) { setDetail({ ...settings, webhook_key: credential.webhook_key }); setError(""); }
      } catch {
        if (active) setError("连接信息加载失败");
      }
    }
    void refresh();
    return () => { active = false; };
  }, [accountId, roleId, connection, client, revision]);
  if (accountId && !detail) return error
    ? <host.ui.InlineError message={error} />
    : <host.ui.AccountStatusCard account={account} pending={null} />;
  return <><ConnectionForm {...props} detail={detail} onChanged={(id) => {
    setRevision((value) => value + 1);
    props.onChanged(id);
  }} />{error ? <host.ui.InlineError message={error} /> : null}</>;
}

function ConnectionForm({ account, roleId, client, host, onChanged, detail }: PluginAccountDetailComponentProps & { detail: (ConnectionDetail & { webhook_key: string }) | null }) {
  const [webhook, setWebhook] = useState(detail?.webhook_url ?? "");
  const secretId = useId();
  const [keyDraft, setKeyDraft] = useState<string | null>(null);
  const secret = keyDraft ?? detail?.webhook_key ?? "";
  const [limit, setLimit] = useState(detail?.max_messages ?? 12);
  const { pending, busy, error, errorDetail, run } = useAccountAction(onChanged);
  const connected = account?.connection === "online" || account?.connection === "connecting";
  const canSave = Boolean(webhook.trim() && secret.trim()) && limit >= 2 && limit <= 100;

  async function save() {
    const ok = await run("connect", async () => {
      const result = await client.call<{ account_id: string }>(rpcMethods["account.save"], {
        role_id: roleId, ...(account ? { account_id: account.id } : {}),
        webhook_url: webhook.trim(), max_messages: limit,
        ...(secret !== detail?.webhook_key ? { webhook_key: secret.trim() } : {}),
      });
      return result.account_id;
    });
    if (ok) setKeyDraft(null);
  }

  async function disconnect() {
    if (!account) return;
    await run("disconnect", async () => {
      await client.call(rpcMethods["account.disconnect"], { account_id: account.id, role_id: roleId });
      return account.id;
    });
  }

  return <div className="grid gap-4">
    <host.ui.AccountStatusCard account={account} pending={pending}
      status={account?.runtimeActive && account.connection === "online" ? { label: "已启用", tone: "success" } : undefined}
      action={connected
      ? { kind: "disconnect", onClick: () => void disconnect() }
      : { kind: "connect", onClick: () => void save(), disabled: !canSave }}>
      <host.ui.Reveal show={Boolean(error)} className="pt-3">
        {error ? <host.ui.InlineError message={error} detail={errorDetail} /> : null}
      </host.ui.Reveal>
    </host.ui.AccountStatusCard>
    <label className="grid gap-2 text-body-sm text-ink-secondary">Webhook
      <input className={inputClass} type="url" value={webhook} disabled={busy || connected} onChange={(event) => setWebhook(event.target.value)} autoComplete="off" />
    </label>
    <div className="grid gap-2 text-body-sm text-ink-secondary">
      <label htmlFor={secretId}>Webhook 密钥</label>
      <CredentialInput id={secretId} value={secret} disabled={busy} readOnly={connected}
        onChange={event => setKeyDraft(event.target.value)} autoComplete="new-password" />
    </div>
    <label className="grid gap-2 text-body-sm text-ink-secondary">单次交流消息上限
      <input className={inputClass} type="number" min={2} max={100} value={limit} disabled={busy || connected} onChange={(event) => setLimit(Number(event.target.value))} />
    </label>
    {detail ? <RoutineConfiguration key={detail.routine_config} text={detail.routine_config} host={host} /> : null}
  </div>;
}
