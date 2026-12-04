import React from "react";
import { Dialog } from "@base-ui/react/dialog";
import { GearSix, WarningCircle } from "@phosphor-icons/react";
import { compactGhostButtonClass, cx, SettingsToggleCard, sidebarNavItemClass } from "@yinfengwindy/shiori-sdk";
import type { ClientPluginCatalogEntry } from "../api/responses.generated";
import { pluginDisplayName, pluginProblem, pluginStateLabel } from "./pluginPresentation";

/** One exact candidate with native and generic settings exposed as separate real entries. */
export function PluginRow({ plugin, pending, unknown, onToggle, onTrust, onOpenDetails, onOpenConfig, nativeSettings, onRecover }: {
  plugin: ClientPluginCatalogEntry; pending: boolean; unknown: boolean;
  onToggle(enabled: boolean): void; onTrust(): void; onOpenDetails(): void; onOpenConfig?: () => void;
  nativeSettings?: { onOpen(): void; label?: string } | null; onRecover(): void;
}) {
  const name = pluginDisplayName(plugin), state = pluginStateLabel(plugin), problem = pluginProblem(plugin);
  return <div className="flex flex-wrap items-start gap-3 border-b border-line-soft py-4 last:border-b-0" data-plugin-row={plugin.entry_ref}>
    <div className="grid min-w-0 flex-1 gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <Dialog.Trigger className={cx(sidebarNavItemClass, "-my-0.5 -ml-1.5 min-w-0 truncate px-1.5 py-0.5 text-left text-body font-medium text-ink hover:text-accent-text")} onClick={onOpenDetails}>{name}</Dialog.Trigger>
        {state ? <span className="inline-flex items-center rounded-full bg-lavender-soft px-2.5 py-0.5 text-caption text-lavender-text">{state}</span> : null}
      </div>
      {plugin.description ? <p className="m-0 truncate text-caption text-ink-muted" title={plugin.description}>{plugin.description}</p> : null}
      {problem ? <p className="m-0 flex items-center gap-1 text-caption text-danger-text"><WarningCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{problem}</p> : null}
      {plugin.trust_pending_restart ? <span className="text-caption text-ink-secondary">信任已保存，重启 Windows Shiori 后加载。</span> : null}
      {plugin.pending?.action === "update" ? <span className="text-caption text-ink-secondary">{plugin.version} → {plugin.pending.version}</span> : null}
      {plugin.can_toggle && !plugin.supports_hot_unload ? <span className="text-caption text-ink-muted">更改需重启</span> : null}
      {unknown ? <span role="status" className="text-caption text-ink-muted">原启停结果待确认</span> : null}
    </div>
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      {plugin.can_trust ? <button type="button" className={compactGhostButtonClass} disabled={pending || unknown} onClick={onTrust}>信任…</button> : null}
      {nativeSettings ? <button type="button" className={compactGhostButtonClass} aria-label={`${name} 设置`} onClick={nativeSettings.onOpen}><GearSix aria-hidden="true" />{nativeSettings.label ?? "设置"}</button> : null}
      {onOpenConfig ? <button type="button" className={compactGhostButtonClass} aria-label={`${name} 通用配置`} onClick={onOpenConfig}>{nativeSettings ? "通用配置" : "配置"}</button> : null}
      {unknown ? <button type="button" className={compactGhostButtonClass} disabled={pending} onClick={onRecover}>查询原操作</button> : null}
      <SettingsToggleCard checked={plugin.enabled && (plugin.can_toggle || Boolean(plugin.pending))} disabled={pending || unknown || !plugin.can_toggle && !plugin.can_trust}
        ariaLabel={`启用 ${name}`} onChange={onToggle} />
    </div>
  </div>;
}
