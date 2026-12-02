import type React from "react";
import { errorMessage, type RoleRecord } from "@yinfengwindy/shiori-sdk";
import type { DesktopSessionStateArgs } from "./desktopSessionTypes";

type Args = DesktopSessionStateArgs & {
  invalidateSessionPagination: () => void;
  latestCallbacks: React.MutableRefObject<Pick<DesktopSessionStateArgs, "applyRoleSnapshot" | "buildNavigationEntry" | "pushNavigationEntry" | "replaceNavigationEntry">>;
};

/** Opens roles while the shared store reconciles their sessions independently of navigation. */
export function createDesktopRoleNavigation({
  store, activeRoleIdRef, openRoleRequestIdRef, setActiveRoleId,
  setActiveIllustration, setSelectedAvatarAsset, setSelectedChatBackground,
  feedback, mainViewRef, latestCallbacks, invalidateSessionPagination,
}: Args) {
  async function openRole(
    roleId: string,
    roleOverride: RoleRecord | null = null,
    options?: { recordHistory?: boolean; preserveCurrentSession?: boolean },
  ): Promise<boolean> {
    invalidateSessionPagination();
    const requestId = ++openRoleRequestIdRef.current;
    const scope = store.getSnapshot().scope;
    const previousRoleId = activeRoleIdRef.current;
    const previousRole = store.getSnapshot().roles.find(item => item.id === previousRoleId);
    const cachedSession = store.readSession(roleId);
    const role = roleOverride ?? store.getSnapshot().roles.find(item => item.id === roleId);
    const preserveCurrentSession = options?.preserveCurrentSession && !cachedSession;
    if (!preserveCurrentSession) {
      if (role) latestCallbacks.current.applyRoleSnapshot(role, cachedSession);
      else { setActiveRoleId(roleId); activeRoleIdRef.current = roleId; }
    }
    try {
      const session = await store.sync(roleId);
      if (requestId !== openRoleRequestIdRef.current) return false;
      if (!session) throw new Error(store.getSnapshot().errors[roleId] || "会话尚未就绪");
      const latestRoles = await store.refreshRoles();
      if (requestId !== openRoleRequestIdRef.current) return false;
      setActiveRoleId(roleId);
      activeRoleIdRef.current = roleId;
      const resolvedRole = (store.getSnapshot().scope === scope ? roleOverride : null)
        ?? latestRoles?.find(item => item.id === roleId)
        ?? store.getSnapshot().roles.find(item => item.id === roleId);
      if (resolvedRole) latestCallbacks.current.applyRoleSnapshot(resolvedRole, store.readSession(roleId));
      else {
        setActiveIllustration(""); setSelectedAvatarAsset(""); setSelectedChatBackground("");
      }
      if (options?.recordHistory !== false) {
        latestCallbacks.current.pushNavigationEntry(latestCallbacks.current.buildNavigationEntry({ kind: "chat" }, roleId));
      } else if (mainViewRef.current.kind === "chat") {
        latestCallbacks.current.replaceNavigationEntry(latestCallbacks.current.buildNavigationEntry({ kind: "chat" }, roleId));
      }
      return true;
    } catch (error) {
      if (requestId !== openRoleRequestIdRef.current) return false;
      if (previousRole && store.getSnapshot().scope === scope) {
        latestCallbacks.current.applyRoleSnapshot(previousRole, store.readSession(previousRoleId));
      }
      else {
        const restoreRoleId = store.getSnapshot().scope === scope ? previousRoleId : "";
        setActiveRoleId(restoreRoleId); activeRoleIdRef.current = restoreRoleId;
        setActiveIllustration(""); setSelectedAvatarAsset(""); setSelectedChatBackground("");
      }
      feedback.error(`打开会话失败：${errorMessage(error, { includeDetail: true })}`);
      return false;
    }
  }

  async function refreshSession(): Promise<void> {
    if (!activeRoleIdRef.current) return;
    if (await openRole(activeRoleIdRef.current, null, { recordHistory: false })) feedback.success("对话已重新载入");
  }

  return { openRole, refreshSession, invalidatePendingNavigation: () => { openRoleRequestIdRef.current++; } };
}
