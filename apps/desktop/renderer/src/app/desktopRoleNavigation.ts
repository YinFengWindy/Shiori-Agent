import type { ClientRole as RoleRecord } from "../../../../client/src/api/responses.generated";
import type React from "react";
import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { DesktopSessionStateArgs } from "./desktopSessionTypes";

type Args = DesktopSessionStateArgs & {
  latestCallbacks: React.MutableRefObject<Pick<DesktopSessionStateArgs, "applyRoleSnapshot" | "buildNavigationEntry" | "pushNavigationEntry" | "replaceNavigationEntry">>;
};

/** Opens roles while the shared store reconciles their sessions independently of navigation. */
export function createDesktopRoleNavigation({
  store, activeRoleIdRef, openRoleRequestIdRef, setActiveRoleId,
  feedback, mainViewRef, latestCallbacks,
}: Args) {
  async function openRole(
    roleId: string,
    roleOverride: RoleRecord | null = null,
    options?: { recordHistory?: boolean; preserveCurrentSession?: boolean; isCurrent?: () => boolean },
  ): Promise<boolean> {
    if (options?.isCurrent?.() === false) return false;
    const requestId = ++openRoleRequestIdRef.current;
    const current = () => requestId === openRoleRequestIdRef.current && options?.isCurrent?.() !== false;
    const scope = store.getSnapshot().scope;
    const previousRoleId = activeRoleIdRef.current;
    const previousRole = store.getSnapshot().roles.find(item => item.id === previousRoleId);
    const cachedSession = store.readSession(roleId);
    const role = roleOverride ?? store.getSnapshot().roles.find(item => item.id === roleId);
    const preserveCurrentSession = options?.preserveCurrentSession && !cachedSession;
    if (!preserveCurrentSession) {
      if (role) latestCallbacks.current.applyRoleSnapshot(role);
      else { setActiveRoleId(roleId); activeRoleIdRef.current = roleId; }
    }
    try {
      const session = await store.sync(roleId);
      if (!current()) return false;
      if (!session) throw new Error(store.getSnapshot().errors[roleId] || "会话尚未就绪");
      const latestRoles = await store.refreshRoles();
      if (!current()) return false;
      setActiveRoleId(roleId);
      activeRoleIdRef.current = roleId;
      const resolvedRole = (store.getSnapshot().scope === scope ? roleOverride : null)
        ?? latestRoles?.find(item => item.id === roleId)
        ?? store.getSnapshot().roles.find(item => item.id === roleId);
      if (resolvedRole) latestCallbacks.current.applyRoleSnapshot(resolvedRole);
      if (options?.recordHistory !== false) {
        latestCallbacks.current.pushNavigationEntry(latestCallbacks.current.buildNavigationEntry({ kind: "chat" }, roleId));
      } else if (mainViewRef.current.kind === "chat") {
        latestCallbacks.current.replaceNavigationEntry(latestCallbacks.current.buildNavigationEntry({ kind: "chat" }, roleId));
      }
      return true;
    } catch (error) {
      if (!current()) return false;
      if (previousRole && store.getSnapshot().scope === scope) {
        latestCallbacks.current.applyRoleSnapshot(previousRole);
      }
      else {
        const restoreRoleId = store.getSnapshot().scope === scope ? previousRoleId : "";
        setActiveRoleId(restoreRoleId); activeRoleIdRef.current = restoreRoleId;
      }
      feedback.error(`打开会话失败：${errorMessage(error, { includeDetail: true })}`);
      return false;
    }
  }

  return {
    openRole,
    /** Record a cached same-role return to chat through the existing history owner. */
    async openMessageRole(roleId: string, current: () => boolean, openChatView: (options: { recordHistory: boolean }) => void) {
      if (!current()) return false;
      const cached = activeRoleIdRef.current === roleId && Boolean(store.readSession(roleId));
      openChatView({ recordHistory: cached });
      return cached || await openRole(roleId, null, { recordHistory: true, isCurrent: current });
    },
    invalidatePendingNavigation: () => { openRoleRequestIdRef.current++; },
  };
}
