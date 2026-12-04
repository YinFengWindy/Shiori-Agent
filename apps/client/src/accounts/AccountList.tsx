import React, { type ComponentType } from "react";
import { accountStatusView } from "@yinfengwindy/shiori-sdk/host-internal";
import { sidebarNavItemClass, compactGhostButtonClass, cx } from "@yinfengwindy/shiori-sdk";
import type { ClientAccount } from "../api/responses.generated";
import { InlineError } from "../shared/feedback/InlineError";
import { AccountAvatar } from "./AccountAvatar";
import { AccountStatusDot } from "./AccountStatusDot";
import { accountSnapshot } from "./accountDraft";
/** Optional platform presentation and explicit Windows-only creation entry. */
export type AccountPlatform = { pluginId: string; label: string; Icon?: ComponentType<{ className?: string }> };
/** Existing accounts remain visible without a private platform login form. */
export function AccountList({ accounts, platforms = [], error, onRefresh, onOpen, onCreate }: {
  accounts: ClientAccount[] | null; platforms?: readonly AccountPlatform[]; error: string; onRefresh(): void; onOpen(account: ClientAccount): void; onCreate?(pluginId: string): void;
}) {
  return <section className="grid gap-3" aria-label="账号">
    {error ? <InlineError message={error} actions={<button className={compactGhostButtonClass} onClick={onRefresh}>重试</button>} /> : null}
    <div className="grid gap-1">
      {accounts?.map(account => {
        const platform = platforms.find(item => item.pluginId === account.plugin_id), display = accountSnapshot(account);
        return <button type="button" className={cx(sidebarNavItemClass, "flex items-center gap-3 text-left")} key={account.account_version} onClick={() => onOpen(account)}>
          <AccountAvatar avatarUrl={account.avatar_url} Icon={platform?.Icon} />
          <span className="grid min-w-0 flex-1"><span className="truncate">{account.display_name || account.platform_account_id}</span><span className="text-body-sm text-ink-muted">{platform?.label || account.platform} · {account.platform_account_id}</span></span>
          <AccountStatusDot status={accountStatusView(display)} />
        </button>;
      })}
      {onCreate ? platforms.filter(platform => !accounts?.some(account => account.plugin_id === platform.pluginId)).map(platform => <button type="button" className={compactGhostButtonClass} key={platform.pluginId} disabled={!accounts} onClick={() => onCreate(platform.pluginId)}>添加 {platform.label} 账号</button>) : null}
      {accounts?.length === 0 ? <p className="text-body-sm text-ink-muted">暂无账号</p> : null}
    </div>
  </section>;
}
