import React from "react";
import type { SettingsSavePhase } from "./settingsPageTypes";
import { shouldShowSettingsFeedback } from "./settingsSaveState";
import { ClientNotice } from "../feedback/ClientNotice";
import { ArrowClockwise, ArrowsClockwise } from "@phosphor-icons/react";

import { compactIconButtonClass } from "../shared/styles";

/** Renders terminal save feedback with the owning retry or read-back action. */
export function SettingsSaveFeedback({
  phase,
  message,
  detail,
  onRetry,
  onReload,
}: {
  phase: SettingsSavePhase;
  message: string;
  detail?: string;
  onRetry?: () => void;
  onReload?: () => void;
}) {
  if (!shouldShowSettingsFeedback(phase, message)) return null;
  const refreshOnly = phase === "refresh-error";
  const retryLabel = refreshOnly ? "重新加载" : phase === "unknown" ? "确认保存结果" : "重试保存";
  const actions = onRetry || onReload ? (
    <>
      {onRetry ? <button className={compactIconButtonClass} type="button" aria-label={retryLabel} title={retryLabel} onClick={onRetry}><ArrowClockwise size={18} /></button> : null}
      {onReload && !refreshOnly ? <button className={compactIconButtonClass} type="button" aria-label="放弃草稿并重新加载" title="放弃草稿并重新加载" onClick={onReload}><ArrowsClockwise size={18} /></button> : null}
    </>
  ) : undefined;
  return <div className="mx-auto mt-4 w-[calc(100%-2rem)] max-w-[560px]">
    <ClientNotice tone="error" message={message} detail={detail} />
    {actions ? <div className="flex justify-end gap-2">{actions}</div> : null}
  </div>;
}
