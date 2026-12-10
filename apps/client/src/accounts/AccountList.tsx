import React, { type ComponentType } from "react";
import { CaretRight, Plus } from "@phosphor-icons/react";
import { accountStatusView } from "@yinfengwindy/shiori-sdk/host-internal";
import { sidebarNavItemClass, compactGhostButtonClass, cx } from "@yinfengwindy/shiori-sdk";
import type { ClientAccount } from "../api/responses.generated";
import { InlineError } from "../shared/feedback/InlineError";
import { AccountAvatar } from "./AccountAvatar";
import { AccountStatusDot } from "./AccountStatusDot";
import { accountSnapshot } from "./accountDraft";
/** Optional platform presentation and explicit Windows-only creation entry. */
export type AccountPlatform = { pluginId: string; label: string; Icon?: ComponentType<{ className?: string }> };

const rowClass = cx(
  sidebarNavItemClass,
  "flex w-full min-w-0 cursor-pointer items-center gap-3 px-2 py-2.5 text-left disabled:cursor-default disabled:opacity-60 disabled:hover:bg-transparent",
);

/** Show every linked account and a creation row for each available channel without one. */
export function AccountList({ accounts, platforms = [], error, onRefresh, onOpen, onCreate }: {
  accounts: ClientAccount[] | null;
  platforms?: readonly AccountPlatform[];
  error: string;
  onRefresh(): void;
  onOpen(account: ClientAccount): void;
  onCreate?(pluginId: string): void;
}) {
  function row(platform: AccountPlatform, account?: ClientAccount) {
    const status = account ? accountStatusView(accountSnapshot(account)) : null;
    const title = account ? account.display_name || account.platform_account_id : platform.label;
    const detail = account ? `${platform.label} · ${account.platform_account_id}`
      : error ? "读取失败" : accounts ? "未添加" : "读取中";
    const Icon = account ? CaretRight : Plus;
    return <button key={account ? `account:${account.account_version}` : `channel:${platform.pluginId}`} type="button" className={rowClass}
      aria-label={status ? `${title}，${status.label}，${detail}` : `添加 ${platform.label} 账号`}
      disabled={!account && (!accounts || Boolean(error))} onClick={() => account ? onOpen(account) : onCreate?.(platform.pluginId)}>
      <AccountAvatar avatarUrl={account?.avatar_url ?? ""} Icon={platform.Icon} />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-body font-medium text-ink">{title}</span>
          {status ? <AccountStatusDot status={status} /> : null}
        </span>
        <span className="truncate text-body-sm text-ink-muted">{detail}</span>
      </span>
      <Icon className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
    </button>;
  }

  const rows = platforms.flatMap(platform => {
    const linked = accounts?.filter(account => account.plugin_id === platform.pluginId);
    if (linked?.length) return linked.map(account => row(platform, account));
    return onCreate ? [row(platform)] : [];
  });
  // A device can manage an existing account even without that plugin's login UI.
  for (const account of accounts ?? []) {
    if (!platforms.some(platform => platform.pluginId === account.plugin_id)) {
      rows.push(row({ pluginId: account.plugin_id, label: account.platform }, account));
    }
  }

  return <section className="grid gap-3" aria-label="账号">
    <h3 className="m-0 text-body font-semibold text-ink">账号</h3>
    {error ? <InlineError message={error} actions={<button type="button" className={compactGhostButtonClass} onClick={onRefresh}>重试</button>} /> : null}
    {rows.length > 0 ? <div className="-mx-2 grid gap-0.5">{rows}</div>
      : accounts && !error ? <p className="m-0 text-body-sm text-ink-muted">{onCreate ? "暂无可用渠道" : "暂无账号"}</p> : null}
  </section>;
}
