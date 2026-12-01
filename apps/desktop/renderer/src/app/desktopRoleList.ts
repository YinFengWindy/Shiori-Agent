import { errorMessage, type RoleRecord } from "@yinfengwindy/shiori-sdk";
import { reconcileRoles } from "../roles/roleListState";
import type { DesktopSessionStateArgs } from "./desktopSessionTypes";
import type { createDesktopSessionCache } from "./desktopSessionCache";
import { createDesktopClientApi } from "../client/desktopClientApi";
type Args = Pick<DesktopSessionStateArgs, "setRoles" | "setUnreadCounts" | "feedback">
  & Pick<ReturnType<typeof createDesktopSessionCache>, "retainCachedRoleSessions">;
/** Refreshes role records and prunes unread counts and cached sessions. */
export function createDesktopRoleList({
  setRoles,
  setUnreadCounts,
  feedback,
  retainCachedRoleSessions
}: Args) {
  async function loadRolesFromBridge(): Promise<RoleRecord[] | null> {
    let payload: Record<string, unknown>;
    try {
      payload = await createDesktopClientApi().request("roles.list", {});
    } catch (error) {
      feedback.error(`角色列表加载失败：${errorMessage(error, { includeDetail: true })}`);
      return null;
    }
    const nextRoles = (payload.roles as RoleRecord[]) ?? [];
    let mergedRoles = nextRoles;
    setRoles((current) => {
      mergedRoles = reconcileRoles(current, nextRoles);
      return mergedRoles;
    });
    setUnreadCounts((current) => {
      const next: Record<string, number> = {};
      nextRoles.forEach((role) => {
        if (current[role.id]) {
          next[role.id] = current[role.id];
        }
      });
      return next;
    });
    retainCachedRoleSessions(nextRoles);
    return mergedRoles;
  }

  return { loadRolesFromBridge };
}
