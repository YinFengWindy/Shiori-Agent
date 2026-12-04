import React, { type ReactNode } from "react";
import type { ClientActivityItem } from "../api/responses.generated";
import { ClientConfirmDialog } from "../feedback/ClientConfirmDialog";
import { useClientOverlay } from "../navigation/ClientNavigation";
import type { HostActionsController } from "./hostActionsController";
import { useHostActionsState } from "./useInstance";

const activityLabels: Record<ClientActivityItem["kind"], string> = {
  turn: "对话回复", queued_input: "排队消息", role_work: "角色任务", subagent: "子代理任务",
  optimizer: "记忆整理", markdown: "文档整理", listening: "消息监听", transaction: "设置或插件操作", pending_package: "待应用的插件变更",
};

/** Mount once in the root so About and plugin actions share one exact confirmation. */
export function HostActionConfirmation({ owner, leading }: { owner: HostActionsController; leading?: ReactNode }) {
  const state = useHostActionsState(owner);
  const prepared = state.preparation;
  const pending = Boolean(state.operation?.pending);
  const open = state.preparing || Boolean(prepared);
  useClientOverlay(open, { dismiss: owner.dismiss, canDismiss: () => !pending });
  const action = prepared?.request.action;
  const label = action === "update.install" ? "重启并安装更新" : action === "application.relaunch" ? "重启 Windows Shiori" : "重启后端";
  const totals = new Map<ClientActivityItem["kind"], number>();
  for (const item of prepared?.confirmation.activity.items ?? []) totals.set(item.kind, (totals.get(item.kind) ?? 0) + (item.count ?? 1));
  return <ClientConfirmDialog open={open} title={state.preparing ? "读取 Windows Shiori 状态" : label}
    description="此操作会结束当前任务，以及交接期间新启动的任务。" confirmLabel={label} busyLabel="正在提交…"
    busy={pending} confirmDisabled={!prepared?.approved || state.preparing} error={state.error}
    leading={leading} onClose={owner.dismiss} onConfirm={() => void owner.confirm()}>
    {prepared ? <div className="grid gap-3 text-body-sm text-ink-secondary">
      {prepared.request.expected_version ? <div>安装版本 {prepared.request.expected_version}</div> : null}
      {totals.size ? <ul className="m-0 grid gap-1 pl-5">{[...totals].map(([kind, count]) => <li key={kind}>{activityLabels[kind]} · {count}</li>)}</ul>
        : <div>当前未观察到活动任务</div>}
      <label className="flex items-start gap-2"><input type="checkbox" checked={prepared.approved} disabled={pending} onChange={event => owner.approve(event.target.checked)} />
        <span>同意结束当前及交接期间启动的任务</span>
      </label>
    </div> : <span role="status">正在读取实际任务状态…</span>}
  </ClientConfirmDialog>;
}
