import React from "react";
import { ClientNotice } from "../feedback/ClientNotice";
import type { InstanceController } from "../instance/instanceController";
import { useHostActionsState, useInstanceState } from "../instance/useInstance";
import { WindowsUpdateCard } from "./WindowsUpdateCard";
import { updatePresentation } from "./updatePresentation";

/** Actual Windows parent's updater; current-device native rescue is supplied separately. */
export function HostUpdateCard({ owner }: { owner: InstanceController }) {
  const state = useInstanceState(owner), action = useHostActionsState(owner.actions);
  const update = state.host?.update ?? null, presentation = updatePresentation(update);
  const available = state.connected && state.info?.host?.available && state.host?.available;
  const capability = presentation.install ? "update.install" : "update.check";
  const canRun = available && state.info?.host?.capabilities.includes(capability) && owner.actions.canStart();
  return <WindowsUpdateCard label="Windows 应用更新" currentVersion={update?.current_version ?? state.info?.host?.version}
    latestVersion={update?.latest_version} progress={update?.phase === "downloading" ? update.progress : null}
    status={presentation.status} actionLabel={presentation.actionLabel} disabled={!canRun || presentation.busy || Boolean(presentation.install && !update?.latest_version)}
    onAction={() => {
      if (presentation.install && update?.latest_version) void owner.actions.prepare("update.install", update.latest_version);
      else void owner.actions.checkUpdates();
    }}>
    <ClientNotice tone="error" message={state.hostError || state.error || action.error} />
    <ClientNotice tone="info" message={action.notice} />
    {action.operation?.outcome === "unknown" ? <ClientNotice tone="warning" message="原 Windows 操作结果待确认，未自动重试"
      action={{ label: "查询原操作", busy: Boolean(action.operation.pending) || !state.connected, run: async () => { await owner.actions.recover(); } }} /> : null}
  </WindowsUpdateCard>;
}
