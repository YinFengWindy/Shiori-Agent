import type { ComponentProps } from "react";
import { RoleTasksPanel as SharedRoleTasksPanel } from "../../../../client/src/tasks/RoleTasksPanel";
import { useRoleTasksContribution } from "../plugins/roleTasksUiRegistry";
import { usePluginEnabledState } from "../plugins/usePluginEnabledState";

export { groupRoleTasks } from "../../../../client/src/tasks/roleTaskPanelState";

/** The host flow is shared; Windows injects the registered scheduler block. */
export function RoleTasksPanel({ roleId, ...props }: Omit<ComponentProps<typeof SharedRoleTasksPanel>, "renderBlock"> & { roleId: string }) {
  const contribution = useRoleTasksContribution(), enabled = usePluginEnabledState();
  const Block = contribution && enabled(contribution.pluginId) && roleId ? contribution.Component : null;
  return <SharedRoleTasksPanel {...props} renderBlock={Block ? (view, onViewChange) => <Block roleId={roleId} view={view} onViewChange={onViewChange} /> : undefined} />;
}
