import React, { useState } from "react";
import { DownloadSimple, FileText } from "@phosphor-icons/react";
import { compactGhostButtonClass, SettingsGroup } from "@yinfengwindy/shiori-sdk";
import { ClientNotice } from "../feedback/ClientNotice";
import { ClientConfirmDialog } from "../feedback/ClientConfirmDialog";
import { useClientOverlay } from "../navigation/ClientNavigation";
import { formatTimestamp } from "../shared/format";
import type { DiagnosticsController } from "./diagnosticsController";
import { useDiagnosticsState } from "./useDiagnostics";

/** Retry device saving against the same immutable safe report until its actual expiry. */
export function DiagnosticsExport({ owner, connected }: { owner: DiagnosticsController; connected: boolean }) {
  const state = useDiagnosticsState(owner), busy = state.collecting || state.saving || state.releasing;
  const [newCollectionFor, setNewCollectionFor] = useState<string | null>(null);
  const confirming = Boolean(newCollectionFor && state.unknown && state.operation?.operation_id === newCollectionFor);
  useClientOverlay(confirming, { dismiss: () => setNewCollectionFor(null), canDismiss: () => !busy });
  const outcome = state.saveResult?.status;
  return <SettingsGroup title="诊断报告"><div className="grid gap-3 py-4">
    <ClientNotice tone="error" message={state.error} />
    {state.report ? <div className="grid gap-1 text-body-sm text-ink-secondary">
      <span>生成于 {formatTimestamp(state.report.created_at)}</span>
      <span>有效期至 {formatTimestamp(state.report.expires_at)}</span>
      {state.report.truncated ? <span>部分条目已因报告大小限制省略</span> : null}
      {state.report.host_status === "unavailable" ? <span>Windows 应用诊断暂不可用</span> : null}
    </div> : null}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={compactGhostButtonClass} disabled={!owner.canCollect()} onClick={() => void owner.collect()}>
        <FileText aria-hidden="true" />{state.collecting ? "正在收集…" : state.report ? "重新收集报告" : "收集诊断报告"}
      </button>
      {state.unknown ? <button type="button" className={compactGhostButtonClass} disabled={!connected || busy} onClick={() => void owner.recover()}>查询原报告</button> : null}
      {state.unknown && state.operation ? <button type="button" className={compactGhostButtonClass} disabled={!connected || busy}
        onClick={() => setNewCollectionFor(state.operation!.operation_id)}>新收集报告</button> : null}
      {state.report ? <>
        <button type="button" className={compactGhostButtonClass} disabled={!connected || busy} onClick={() => void owner.save()}><DownloadSimple aria-hidden="true" />{state.saving ? "正在保存…" : "保存到当前设备"}</button>
        <button type="button" className={compactGhostButtonClass} disabled={busy} onClick={() => void owner.release()}>释放报告</button>
      </> : null}
    </div>
    {outcome ? <span role="status" className="text-body-sm text-ink-secondary">{outcome === "saved" ? "已保存到当前设备" : outcome === "download-requested" ? "已发起浏览器下载" : "已取消保存"}</span> : null}
    <ClientConfirmDialog open={confirming} title="新收集诊断报告" destructive={false} confirmLabel="新收集报告" busy={busy}
      description="原报告结果仍未知。继续后将停止查询原报告，单独收集一份新报告；原报告可能仍占用额度，直到自动到期。"
      onClose={() => setNewCollectionFor(null)} onConfirm={() => {
        if (newCollectionFor) void owner.collectNewAfterUnknown(newCollectionFor);
        setNewCollectionFor(null);
      }} />
  </div></SettingsGroup>;
}
