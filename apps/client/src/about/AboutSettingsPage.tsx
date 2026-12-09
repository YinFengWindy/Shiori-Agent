import React, { type ReactNode } from "react";
import { compactGhostButtonClass, SettingsGroup } from "@yinfengwindy/shiori-sdk";
import type { ClientHostUpdateSnapshot } from "../api/responses.generated";
import type { InstanceController } from "../instance/instanceController";
import { useHostActionsState, useInstanceState } from "../instance/useInstance";
import type { DiagnosticsController } from "../diagnostics/diagnosticsController";
import { DiagnosticsExport } from "../diagnostics/DiagnosticsExport";
import { AboutContacts } from "./AboutContacts";
import { HostUpdateCard } from "./HostUpdateCard";

/** Full common About content; Windows can wrap the actual card in its existing mascot. */
export function AboutSettingsPage({ instance, diagnostics, clientVersion, renderUpdateCard, nativeActions, deviceUpdate }: {
  instance: InstanceController; diagnostics: DiagnosticsController; clientVersion: string | null;
  renderUpdateCard?(card: ReactNode, state: { phase: ClientHostUpdateSnapshot["phase"] | undefined; failed: boolean }): ReactNode;
  nativeActions?: ReactNode;
  /** Locally installed client version and updater, separate from the connected host. */
  deviceUpdate?: ReactNode;
}) {
  const state = useInstanceState(instance), actions = useHostActionsState(instance.actions);
  const card = <HostUpdateCard owner={instance} />;
  const enabled = state.connected && state.info?.host?.available && instance.actions.canStart();
  const capabilities = state.info?.host?.capabilities ?? [];
  const hostActions = <SettingsGroup title="Windows Shiori"><div className="flex flex-wrap gap-2 py-4">
    <button type="button" className={compactGhostButtonClass} disabled={!enabled || !capabilities.includes("backend.restart")} onClick={() => void instance.actions.prepare("backend.restart")}>重启后端</button>
    <button type="button" className={compactGhostButtonClass} disabled={!enabled || !capabilities.includes("application.relaunch")} onClick={() => void instance.actions.prepare("application.relaunch")}>重启 Windows Shiori</button>
    <button type="button" className={compactGhostButtonClass} disabled={!state.connected || state.loading} onClick={() => void instance.refresh()}>刷新状态</button>
    {nativeActions}
  </div></SettingsGroup>;
  const hostUpdate = renderUpdateCard ? renderUpdateCard(card, { phase: state.host?.update?.phase,
    failed: Boolean(state.error || state.hostError || actions.error || state.host?.update?.error_code) }) : card;
  return <div className="grid gap-7" data-testid="about-settings">
    {deviceUpdate ?? hostUpdate}
    <SettingsGroup title={deviceUpdate ? "连接的实例" : "版本"}><dl className="m-0 grid gap-3 py-4 text-body-sm">
      {!deviceUpdate && <div><dt className="text-ink-muted">当前客户端</dt><dd className="m-0 text-ink">{clientVersion ?? "未知"}</dd></div>}
      <div><dt className="text-ink-muted">连接的后端</dt><dd className="m-0 text-ink">{state.info?.backend.version ?? "未知"}</dd></div>
      {state.info?.backend.build_id ? <div><dt className="text-ink-muted">后端构建</dt><dd className="m-0 break-all text-ink">{state.info.backend.build_id}</dd></div> : null}
      <div><dt className="text-ink-muted">连接状态</dt><dd className="m-0 text-ink">{state.connected ? "已连接" : "未连接"}</dd></div>
    </dl></SettingsGroup>
    {deviceUpdate ? state.info?.host?.available && <details className="mobile-settings-disclosure">
      <summary>管理远程 Windows 实例</summary>
      {hostUpdate}{hostActions}
    </details> : hostActions}
    <DiagnosticsExport owner={diagnostics} connected={state.connected} />
    <AboutContacts />
  </div>;
}
