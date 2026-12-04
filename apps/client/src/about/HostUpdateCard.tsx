import React from "react";
import { ArrowClockwise, ArrowSquareOut } from "@phosphor-icons/react";
import { badgeClass, cardClass, compactButtonSizeClass, cx, ghostButtonSurfaceClass, primaryButtonSurfaceClass } from "@yinfengwindy/shiori-sdk";
import { ClientNotice } from "../feedback/ClientNotice";
import type { InstanceController } from "../instance/instanceController";
import { useHostActionsState, useInstanceState } from "../instance/useInstance";
import { AboutLink } from "./AboutLink";
import { updatePresentation } from "./updatePresentation";

/** Actual Windows parent's updater; current-device native rescue is supplied separately. */
export function HostUpdateCard({ owner }: { owner: InstanceController }) {
  const state = useInstanceState(owner), action = useHostActionsState(owner.actions);
  const update = state.host?.update ?? null, presentation = updatePresentation(update);
  const available = state.connected && state.info?.host?.available && state.host?.available;
  const capability = presentation.install ? "update.install" : "update.check";
  const canRun = available && state.info?.host?.capabilities.includes(capability) && owner.actions.canStart();
  return <section className={cx(cardClass, "grid gap-5 p-5 sm:p-6")} aria-label="Windows 应用更新">
    <div className="flex min-w-0 items-center gap-4">
      <img src={new URL("../../../../assets/shiori-app-icon.png", import.meta.url).href} alt="" className="h-16 w-16 shrink-0 object-contain" />
      <div className="grid min-w-0 gap-1.5"><h3 className="m-0 font-display text-title text-ink">Windows Shiori</h3>
        <span className={cx(badgeClass, "w-fit tabular-nums")}>当前版本 {update?.current_version ? `v${update.current_version}` : state.info?.host?.version ? `v${state.info.host.version}` : "未知"}</span>
      </div>
    </div>
    <div className="grid gap-3 border-t border-line-soft pt-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-[200px]">
          <p className="m-0 text-body-sm text-ink-secondary" role="status">{presentation.status}</p>
          {update?.latest_version ? <p className="m-0 mt-0.5 break-all text-caption text-ink-muted">新版本 v{update.latest_version}</p> : null}
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button type="button" disabled={!canRun || presentation.busy || Boolean(presentation.install && !update?.latest_version)} onClick={() => {
            if (presentation.install && update?.latest_version) void owner.actions.prepare("update.install", update.latest_version);
            else void owner.actions.checkUpdates();
          }} className={cx(primaryButtonSurfaceClass, compactButtonSizeClass)}><ArrowClockwise size={16} aria-hidden="true" />{presentation.actionLabel}</button>
          <AboutLink href="https://github.com/YinFengWindy/Shiori-Agent/releases/latest" className={cx(ghostButtonSurfaceClass, compactButtonSizeClass, "no-underline")}><ArrowSquareOut size={16} aria-hidden="true" />更新日志</AboutLink>
        </div>
      </div>
      {update?.phase === "downloading" ? <div className="flex items-center gap-3">
        <progress aria-label="更新下载进度" max={100} value={update.progress} className="h-2 min-w-0 flex-1 accent-accent" />
        <span className="w-12 text-right text-body-sm tabular-nums text-ink-secondary">{Math.floor(update.progress)}%</span>
      </div> : null}
      <ClientNotice tone="error" message={state.hostError || state.error || action.error} />
      <ClientNotice tone="info" message={action.notice} />
      {action.operation?.outcome === "unknown" ? <ClientNotice tone="warning" message="原 Windows 操作结果待确认，未自动重试"
        action={{ label: "查询原操作", busy: Boolean(action.operation.pending) || !state.connected, run: async () => { await owner.actions.recover(); } }} /> : null}
    </div>
  </section>;
}
