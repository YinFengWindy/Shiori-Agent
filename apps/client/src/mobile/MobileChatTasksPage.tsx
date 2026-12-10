import React, { type ReactNode } from "react";
import { useClientOverlay } from "../navigation/ClientNavigation";
import { RoleTasksPanel } from "../tasks/RoleTasksPanel";
import type { useRoleTasks } from "../tasks/useRoleTasks";
import { MobileChatToolPage } from "./MobileChatToolPage";

function TasksFrame({ children, backToList, onBack }: {
  children: ReactNode;
  backToList?: () => void;
  onBack(): void;
}) {
  const back = backToList ?? onBack;
  // Only a visible detail needs its own system Back entry above the list route.
  useClientOverlay(Boolean(backToList), { dismiss: back });
  return <MobileChatToolPage title="后台任务" onBack={back} scroll="content">
    <div className="mobile-chat-tasks-panel">{children}</div>
  </MobileChatToolPage>;
}

/** Mobile route for the current role's background tasks. */
export function MobileChatTasksPage({ tasks, onBack }: {
  tasks: Pick<ReturnType<typeof useRoleTasks>, "tasks" | "error" | "notice" | "cancellingTaskKey" | "unknownTaskKeys" | "clearError" | "cancel">;
  onBack(): void;
}) {
  return <RoleTasksPanel tasks={tasks.tasks} cancellingTaskKey={tasks.cancellingTaskKey} unknownTaskKeys={tasks.unknownTaskKeys}
    error={tasks.error} notice={tasks.notice} onClearError={tasks.clearError} onCancel={tasks.cancel}
    renderFrame={(content, backToList) => <TasksFrame backToList={backToList} onBack={onBack}>{content}</TasksFrame>}
  />;
}
