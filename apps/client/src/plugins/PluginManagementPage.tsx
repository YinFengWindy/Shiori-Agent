import React from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Plus } from "@phosphor-icons/react";
import { compactGhostButtonClass, settingsGroupStackClass } from "@yinfengwindy/shiori-sdk";
import type { ClientPluginCatalogEntry } from "../api/responses.generated";
import { ClientNotice } from "../feedback/ClientNotice";
import type { InstanceController } from "../instance/instanceController";
import { useClientOverlay } from "../navigation/ClientNavigation";
import type { PluginCatalogController } from "./pluginCatalogController";
import type { PluginPackageController } from "./pluginPackageController";
import { usePluginCatalogState } from "./usePluginCatalog";
import { usePluginPackageState } from "./usePluginPackage";
import { groupPlugins, pluginProblem } from "./pluginPresentation";
import { PluginDetailsDialog } from "./PluginDetailsDialog";
import { PluginGroupSection } from "./PluginGroupSection";
import { PluginRestartBanner } from "./PluginRestartBanner";
import { PluginRow } from "./PluginRow";

/** Shell-owned navigation and native registry actions surround one portable catalog view. */
export function PluginManagementPage({ catalog, packages, instance, selectedEntryRef, onSelectEntry, onOpenConfig, onRequestTrust, nativeSettings }: {
  catalog: PluginCatalogController; packages: PluginPackageController; instance: InstanceController;
  selectedEntryRef: string | null; onSelectEntry(entryRef: string | null): void;
  onOpenConfig(entry: ClientPluginCatalogEntry): void; onRequestTrust(entry: ClientPluginCatalogEntry, enable: boolean): void;
  nativeSettings?(entry: ClientPluginCatalogEntry): { onOpen(): void; label?: string } | null;
}) {
  const state = usePluginCatalogState(catalog), packageState = usePluginPackageState(packages);
  const rows = state.catalog?.plugins, details = selectedEntryRef ? catalog.findEntry(selectedEntryRef) ?? null : null;
  const busy = packages.busy(), closeDetails = () => onSelectEntry(null);
  useClientOverlay(selectedEntryRef !== null, { dismiss: closeDetails, canDismiss: () => !busy });
  return <Dialog.Root open={selectedEntryRef !== null} onOpenChange={open => { if (!open && !busy) closeDetails(); }}>
    <div className="grid gap-4">
      {rows ? <PluginRestartBanner plugins={rows} instance={instance} /> : null}
      <div role="toolbar" aria-label="插件操作" className="flex justify-end gap-2">
        <button type="button" className={compactGhostButtonClass} disabled={!state.connected || state.loading} onClick={() => { void catalog.refresh(); }}>刷新</button>
        <button type="button" className={compactGhostButtonClass} aria-label="安装插件 ZIP" disabled={!state.connected || busy || Boolean(packageState.draft || packageState.uninstall)} onClick={() => { void packages.pickPackage(); }}><Plus aria-hidden="true" />安装插件</button>
      </div>
      <ClientNotice tone="error" message={state.error || packageState.error} /><ClientNotice tone="info" message={packageState.notice} />
      {packageState.operations.filter(action => action.unknown && action.id !== packageState.draft?.operationId && action.id !== packageState.uninstall?.operationId).map(action =>
        <div key={action.id} className="grid gap-2 rounded-md border border-line-soft p-3">
          <span className="text-body-sm text-ink-secondary">原{action.kind === "confirm" ? "安装" : action.kind === "cancel" ? "取消准备" : "卸载"}结果仍未知</span>
          <ClientNotice tone="error" message={action.error} />
          <button type="button" className={compactGhostButtonClass} disabled={!state.connected || action.pending} onClick={() => { void packages.recover(action.id); }}>查询原操作</button>
        </div>)}
      {packageState.cleanupAttachments.length ? <button type="button" className={compactGhostButtonClass} onClick={() => { void packages.cleanupAttachments(); }}>重试释放准备文件</button> : null}
      {!rows ? <span role="status">{state.loading ? "正在加载插件列表…" : "插件列表暂不可用"}</span> : <div className={settingsGroupStackClass}>
        {groupPlugins(rows).map(group => <PluginGroupSection key={group.category} group={group} problemCount={group.plugins.filter(plugin => pluginProblem(plugin)).length}>
          {group.plugins.map(plugin => {
            const action = catalog.operationFor(plugin);
            return <div key={plugin.entry_ref}><PluginRow plugin={plugin} pending={!state.connected || busy || Boolean(action?.pending)} unknown={Boolean(action?.unknown)}
              onToggle={enabled => { if (enabled && plugin.can_trust) onRequestTrust(plugin, true); else void catalog.setEnabled(plugin, enabled); }}
              onTrust={() => onRequestTrust(plugin, false)} onRecover={() => { void catalog.recover(plugin); }}
              onOpenDetails={() => onSelectEntry(plugin.entry_ref)} nativeSettings={nativeSettings?.(plugin)}
              onOpenConfig={plugin.has_config_schema && plugin.candidate_ref ? () => onOpenConfig(plugin) : undefined} />
              <ClientNotice tone="error" message={action?.error ?? ""} /></div>;
          })}
        </PluginGroupSection>)}
      </div>}
      <PluginDetailsDialog plugin={details} busy={busy} error={packageState.error}
        onUpdate={() => { if (details) void packages.pickPackage(details); }} onUninstall={() => { if (details) packages.requestUninstall(details); }} />
    </div>
  </Dialog.Root>;
}
