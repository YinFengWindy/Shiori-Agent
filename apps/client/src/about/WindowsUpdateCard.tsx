import React, { type ReactNode } from "react";
import { ArrowClockwise, ArrowSquareOut } from "@phosphor-icons/react";
import { badgeClass, cardClass, compactButtonSizeClass, cx, ghostButtonSurfaceClass, primaryButtonSurfaceClass } from "@yinfengwindy/shiori-sdk";
import { AboutLink } from "./AboutLink";

/** The same update card displays either the Windows host or the offline local updater. */
export function WindowsUpdateCard({ label, currentVersion, latestVersion, progress, status, actionLabel, disabled, onAction, children }: {
  label: string; currentVersion?: string | null; latestVersion?: string | null; progress?: number | null;
  status: string | null; actionLabel: string; disabled: boolean; onAction(): void; children: ReactNode;
}) {
  return <section className={cx(cardClass, "grid gap-5 p-5 sm:p-6")} aria-label={label}>
    <div className="flex min-w-0 items-center gap-4">
      <img src={new URL("../../../../assets/shiori-app-icon.png", import.meta.url).href} alt="" className="h-16 w-16 shrink-0 object-contain" />
      <div className="grid min-w-0 gap-1.5"><h3 className="m-0 font-display text-title text-ink">Windows Shiori</h3>
        <span className={cx(badgeClass, "w-fit tabular-nums")}>当前版本 {currentVersion ? `v${currentVersion}` : "未知"}</span>
      </div>
    </div>
    <div className="grid gap-3 border-t border-line-soft pt-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-[200px]">
          <p className="m-0 text-body-sm text-ink-secondary" role="status">{status}</p>
          {latestVersion ? <p className="m-0 mt-0.5 break-all text-caption text-ink-muted">新版本 v{latestVersion}</p> : null}
        </div>
        <div className="flex flex-wrap gap-2.5">
          <button type="button" disabled={disabled} onClick={onAction} className={cx(primaryButtonSurfaceClass, compactButtonSizeClass)}><ArrowClockwise size={16} aria-hidden="true" />{actionLabel}</button>
          <AboutLink href="https://github.com/YinFengWindy/Shiori-Agent/releases/latest" className={cx(ghostButtonSurfaceClass, compactButtonSizeClass, "no-underline")}><ArrowSquareOut size={16} aria-hidden="true" />更新日志</AboutLink>
        </div>
      </div>
      {progress != null ? <div className="flex items-center gap-3">
        <progress aria-label="更新下载进度" max={100} value={progress} className="h-2 min-w-0 flex-1 accent-accent" />
        <span className="w-12 text-right text-body-sm tabular-nums text-ink-secondary">{Math.floor(progress)}%</span>
      </div> : null}
      {children}
    </div>
  </section>;
}
