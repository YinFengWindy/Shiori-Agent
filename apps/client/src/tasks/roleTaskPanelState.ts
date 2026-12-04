import type { ClientRoleTask } from "../api/responses.generated";
/** A task run is identified by every formal origin component, never its display ID. */
export function taskRefKey(ref: ClientRoleTask["task_ref"]) {
  return ref.kind === "subagent" ? JSON.stringify([ref.kind, ref.epoch, ref.generation, ref.id, ref.started_at]) : JSON.stringify([ref.kind, ref.epoch, ref.provider_id, ref.run_id, ref.started_at]);
}
/** Host detail selection is independent of the private scheduler's own view token. */
export type RoleTaskPanelView = { kind: "list" } | { kind: "detail"; taskRef: ClientRoleTask["task_ref"] } | { kind: "block"; blockView: string };
export const taskKindLabels = { subagent: "后台任务", memory_maintenance: "记忆维护" };
export const taskStatusLabels: Record<string, string> = { running: "进行中" };
/** Preserve the existing task-kind presentation order. */
export function groupRoleTasks(tasks: ClientRoleTask[]) {
  return (["subagent", "memory_maintenance"] as const).map(kind => ({ kind, tasks: tasks.filter(task => task.kind === kind) }));
}
/** The private block owns its token; an empty token returns to the shared list. */
export function blockPanelView(blockView: string): RoleTaskPanelView { return blockView ? { kind: "block", blockView } : { kind: "list" }; }
/** A replacement run with the same label/ID must not enter the previous detail. */
export function reconcileRoleTaskPanelView(view: RoleTaskPanelView, tasks: ClientRoleTask[]): RoleTaskPanelView {
  return view.kind !== "detail" || tasks.some(task => taskRefKey(task.task_ref) === taskRefKey(view.taskRef)) ? view : { kind: "list" };
}
