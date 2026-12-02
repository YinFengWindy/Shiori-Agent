import React, { type ReactNode } from "react";
import { cx, ghostButtonClass } from "@yinfengwindy/shiori-sdk";

/** A concrete recovery action supplied by the failure's existing owner. */
export type ClientNoticeProps = {
  message: string;
  detail?: string;
  tone: "error" | "warning" | "info";
  action?: { label: string; busy: boolean; run(): void | Promise<void> };
  leading?: ReactNode;
};

/** Display an owned failure without inventing a reconnect policy or error state. */
export function ClientNotice({ message, detail, tone, action, leading }: ClientNoticeProps) {
  if (!message) return null;
  return <div role={tone === "error" ? "alert" : "status"} className={cx("flex items-start gap-3 rounded-md border p-3 text-body-sm", tone === "error" ? "border-danger/30 bg-danger-soft text-danger-text" : "border-line bg-surface-soft text-ink-secondary")}>
    {leading}
    <div className="min-w-0 flex-1"><p>{message}</p>{detail ? <p className="mt-1 whitespace-pre-wrap">{detail}</p> : null}</div>
    {action ? <button type="button" className={ghostButtonClass} disabled={action.busy} onClick={() => { void action.run(); }}>{action.label}</button> : null}
  </div>;
}
