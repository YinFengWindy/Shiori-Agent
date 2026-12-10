import React from "react";
import { ClientNotice } from "../feedback/ClientNotice";
import type { InstanceController } from "../instance/instanceController";
import { useHostActionsState, useInstanceState } from "../instance/useInstance";
import { WindowsUpdateCard } from "./WindowsUpdateCard";
import { updatePresentation } from "./updatePresentation";

/** Actual Windows parent's updater; current-device native rescue is supplied separately. */
export function HostUpdateCard({ owner }: { owner: InstanceController }) {
  const state = useInstanceState(owner), action = useHostActionsState(owner.actions);
  const target = state.info?.host;
  const update = state.host?.available && !state.hostError ? state.host.update : null;
  const presentation = updatePresentation(update);
  const retryStatus = target?.available && !update;
  const capability = presentation.install ? "update.install" : "update.check";
  const canRun = state.connected && target?.available && !state.hostLoading && owner.actions.canStart()
    && (retryStatus || (target.capabilities.includes(capability) && !presentation.busy && (!presentation.install || update?.latest_version)));
  return <WindowsUpdateCard label="Windows 应用更新" currentVersion={update?.current_version ?? target?.version}
    latestVersion={update?.latest_version} progress={update?.phase === "downloading" ? update.progress : null}
    status={presentation.status} actionLabel={retryStatus ? "重试读取更新状态" : presentation.actionLabel} disabled={!canRun}
    onAction={() => {
      // A retry reads the status only. The user chooses the action for the returned version.
      if (retryStatus) { void owner.refreshHost(); return; }
      if (presentation.install && update?.latest_version) void owner.actions.prepare("update.install", update.latest_version);
      else void owner.actions.checkUpdates();
    }}>
    <ClientNotice tone="error" message={state.hostError || state.error || action.error} />
    <ClientNotice tone="info" message={action.notice} />
    {action.operation?.outcome === "unknown" ? <ClientNotice tone="warning" message="原 Windows 操作结果待确认，未自动重试"
      action={{ label: "查询原操作", busy: Boolean(action.operation.pending) || !state.connected, run: async () => { await owner.actions.recover(); } }} /> : null}
  </WindowsUpdateCard>;
}
