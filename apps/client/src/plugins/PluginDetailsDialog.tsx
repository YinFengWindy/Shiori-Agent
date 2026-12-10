import React, { useId, useState } from "react";
import { ghostButtonClass } from "@yinfengwindy/shiori-sdk";
import { DialogFrame } from "@yinfengwindy/shiori-sdk/host-internal";
import type { ClientPluginCatalogEntry } from "../api/responses.generated";
import { ClientNotice } from "../feedback/ClientNotice";
import { SettingsDisclosure, SettingsDisclosureToggle } from "../settings/SettingsDisclosure";
import { dangerGhostButtonClass } from "../shared/styles";
import { pluginDisplayName, pluginProblem } from "./pluginPresentation";

/** Safe details stay bound to one catalog entry; a removed candidate is explicitly unavailable. */
export function PluginDetailsDialog({ plugin, busy, error, onUpdate, onUninstall }: {
  plugin: ClientPluginCatalogEntry | null; busy: boolean; error: string; onUpdate(): void; onUninstall(): void;
}) {
  const footer = plugin && (plugin.can_update || plugin.can_uninstall) ? <div className="flex flex-wrap justify-end gap-3 border-t border-line-soft pt-4">
    {plugin.can_update ? <button type="button" data-plugin-action="update" className={ghostButtonClass} disabled={busy} onClick={onUpdate}>从 ZIP 更新</button> : null}
    {plugin.can_uninstall ? <button type="button" data-plugin-action="uninstall" className={dangerGhostButtonClass} disabled={busy} onClick={onUninstall}>卸载插件</button> : null}
  </div> : null;
  return <DialogFrame title={plugin ? pluginDisplayName(plugin) : "插件详情"} closeLabel="关闭插件详情" closeDisabled={busy} bodyClassName="grid content-start gap-4" footer={footer}>
    {!plugin ? <ClientNotice tone="warning" message="原插件候选已不可用，请关闭后重新选择" /> : <>
      {plugin.description ? <p className="m-0 whitespace-pre-wrap break-words text-body text-ink-secondary">{plugin.description}</p> : null}
      <ClientNotice tone="error" message={pluginProblem(plugin) ?? ""} />
      {plugin.has_custom_entry ? <span className="text-body-sm text-ink-secondary">自定义插件界面需在支持该插件的客户端打开。</span> : null}
      {plugin.pending?.status === "pending" || plugin.trust_pending_restart ? <span className="text-body-sm text-ink-secondary">重启 Windows Shiori 后生效。</span> : null}
      <DeveloperDetails key={plugin.entry_ref} plugin={plugin} />
    </>}
    <ClientNotice tone="error" message={error} />
  </DialogFrame>;
}

function DeveloperDetails({ plugin }: { plugin: ClientPluginCatalogEntry }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <section className="rounded-md border border-line-soft bg-surface-soft">
    <SettingsDisclosureToggle fullWidth open={open} controls={id} onToggle={() => setOpen(current => !current)}>开发者详情</SettingsDisclosureToggle>
    <SettingsDisclosure open={open} id={id}>
      <dl className="m-0 grid gap-3 break-words border-t border-line-soft px-3 py-3 text-body-sm">
        <div><dt className="text-ink-muted">ID</dt><dd className="m-0 break-all font-mono">{plugin.plugin_id}</dd></div>
        <div><dt className="text-ink-muted">版本</dt><dd className="m-0">{plugin.version || "—"}{plugin.pending?.action === "update" ? ` → ${plugin.pending.version}` : ""}</dd></div>
        <div><dt className="text-ink-muted">来源</dt><dd className="m-0">{plugin.source} · {plugin.location_label}</dd></div>
        <div><dt className="text-ink-muted">状态</dt><dd className="m-0">{plugin.state}</dd></div>
        {plugin.channels.length ? <div><dt className="text-ink-muted">渠道</dt><dd className="m-0">{plugin.channels.map(channel => channel.label || channel.name).join("、")}</dd></div> : null}
        {plugin.dependencies.length ? <div><dt className="text-ink-muted">依赖</dt><dd className="m-0">{plugin.dependencies.map(dependency => `${dependency.plugin_id}${dependency.required ? "" : "（可选）"}`).join("、")}</dd></div> : null}
        {plugin.diagnostic && !plugin.trust_pending_restart ? <div><dt className="text-ink-muted">诊断</dt><dd className="m-0 text-danger-text">{plugin.diagnostic.code} · {plugin.diagnostic.message}</dd></div> : null}
        {plugin.account_error_count ? <div><dt className="text-ink-muted">账号</dt><dd className="m-0 text-danger-text">{plugin.account_error_count} 个账号未能加载</dd></div> : null}
        {plugin.pending?.error ? <div><dt className="text-ink-muted">安装记录</dt><dd className="m-0 text-danger-text">{plugin.pending.error}</dd></div> : null}
      </dl>
    </SettingsDisclosure>
  </section>;
}
