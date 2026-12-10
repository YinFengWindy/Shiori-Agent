import React, { useState, type ReactNode } from "react";
import type { ClientRoleTask } from "../api/responses.generated";
import { RoleTaskDetails } from "./RoleTaskDetails";
import { RoleTaskList } from "./RoleTaskList";
import {
  blockPanelView,
  reconcileRoleTaskPanelView,
  taskRefKey,
  type RoleTaskPanelView
} from "./roleTaskPanelState";

/** Shared list/detail/cancel flow, with the actual Windows scheduler injected as a private slot. */
export function RoleTasksPanel({
  tasks,
  cancellingTaskKey,
  unknownTaskKeys,
  error,
  notice,
  onClearError,
  onCancel,
  renderBlock,
  renderFrame = content => content
}: {
  tasks: ClientRoleTask[];
  cancellingTaskKey: string;
  unknownTaskKeys: readonly string[];
  error: string;
  notice: string;
  onClearError(): void;
  onCancel(task: ClientRoleTask): Promise<boolean>;
  renderBlock?: (view: string, onViewChange: (view: string) => void) => ReactNode;
  /** A routed frame can share the detail's Back action without owning its selection. */
  renderFrame?: (content: ReactNode, backToList?: () => void) => ReactNode;
}) {
  const [requested, setRequested] = useState<RoleTaskPanelView>({ kind: "list" }),
    [confirming, setConfirming] = useState("");
  const view = reconcileRoleTaskPanelView(requested, tasks);
  const navigate = (next: RoleTaskPanelView) => {
    onClearError();
    setConfirming("");
    setRequested(next);
  };
  const block = (value: string) => navigate(blockPanelView(value));
  if (view.kind === "block" && renderBlock) return renderBlock(view.blockView, block);
  const selected = view.kind === "detail"
    ? tasks.find(task => taskRefKey(task.task_ref) === taskRefKey(view.taskRef))
    : null;
  if (selected) {
    const key = taskRefKey(selected.task_ref);
    const backToList = () => navigate({ kind: "list" });
    return renderFrame(<RoleTaskDetails
      task={selected}
      cancelling={cancellingTaskKey === key}
      error={error}
      cancelBlockedReason={unknownTaskKeys.includes(key) ? "取消结果待确认，未自动重试" : ""}
      confirmingCancel={confirming === key}
      onBack={backToList}
      onBeginCancel={() => setConfirming(key)}
      onDismissCancel={() => setConfirming("")}
      onCancel={() => {
        void onCancel(selected).then(ok => {
          if (ok) backToList();
        });
      }}
    />, backToList);
  }
  return renderFrame(<div className="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)]">{
    error || notice
      ? <p role="status" className="text-caption text-ink-muted">{error || notice}</p>
      : <span />
  }<RoleTaskList
    tasks={tasks}
    block={renderBlock?.("", block)}
    onSelect={taskRef => navigate({ kind: "detail", taskRef })}
  /></div>);
}
