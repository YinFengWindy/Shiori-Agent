import React from "react";
import { ArrowsClockwise } from "@phosphor-icons/react";
import { compactGhostButtonClass } from "@yinfengwindy/shiori-sdk";
import type { ClientPluginCatalogEntry } from "../api/responses.generated";
import type { InstanceController } from "../instance/instanceController";
import { useHostActionsState, useInstanceState } from "../instance/useInstance";
import { ClientNotice } from "../feedback/ClientNotice";
import { pluginsAwaitingRestart } from "./pluginPresentation";

/** Package application uses the real Windows relaunch owner and its root confirmation. */
export function PluginRestartBanner({ plugins, instance }: { plugins: readonly ClientPluginCatalogEntry[]; instance: InstanceController }) {
  const state = useInstanceState(instance), action = useHostActionsState(instance.actions);
  const count = pluginsAwaitingRestart(plugins).length;
  if (!count) return null;
  const available = state.connected && state.info?.host?.available && state.info.host.capabilities.includes("application.relaunch");
  return <div className="grid gap-2 rounded-lg bg-lavender-soft px-4 py-3 text-body text-lavender-text">
    <div className="flex flex-wrap items-center gap-3" role="status"><ArrowsClockwise className="h-4 w-4" aria-hidden="true" />
      <span className="min-w-0 flex-1">有 {count} 项更改需要重启 Windows Shiori 后生效</span>
      <button type="button" className={compactGhostButtonClass} disabled={!available || !instance.actions.canStart()} onClick={() => { void instance.actions.prepare("application.relaunch"); }}>重启 Windows Shiori</button>
    </div>
    {!available ? <span className="text-caption">Windows Shiori 当前不可用</span> : null}
    <ClientNotice tone="error" message={action.error} /><ClientNotice tone="info" message={action.notice} />
    {action.operation?.outcome === "unknown" ? <button type="button" className={compactGhostButtonClass} disabled={!available || action.operation.pending} onClick={() => { void instance.actions.recover(); }}>查询原 Windows 操作</button> : null}
  </div>;
}
