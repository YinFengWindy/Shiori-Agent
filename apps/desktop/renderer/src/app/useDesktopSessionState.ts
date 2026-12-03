import { useLatestRef, type SessionPayload } from "@yinfengwindy/shiori-sdk";
import type { DesktopSessionStateArgs } from "./desktopSessionTypes";
import { createDesktopRoleNavigation } from "./desktopRoleNavigation";

/** Adapts desktop navigation and remaining private actions to one shared business store. */
export function useDesktopSessionState(args: DesktopSessionStateArgs) {
  const { store, activeRoleIdRef } = args;
  const latestCallbacks = useLatestRef({
    applyRoleSnapshot: args.applyRoleSnapshot,
    buildNavigationEntry: args.buildNavigationEntry,
    pushNavigationEntry: args.pushNavigationEntry,
    replaceNavigationEntry: args.replaceNavigationEntry,
  });
  const navigation = createDesktopRoleNavigation({ ...args, latestCallbacks });

  return {
    removeCachedRoleSession: store.removeRole,
    loadRolesFromBridge: store.refreshRoles,
    ...navigation,
    updateCommittedActiveSession: (updater: (current: SessionPayload | null) => SessionPayload | null) => {
      store.updateSession(activeRoleIdRef.current, updater);
    },
    receiveChatEvent: store.receive,
    resetSharedChat: () => {
      navigation.invalidatePendingNavigation();
      store.disconnect();
    },
    connectSharedChat: store.resetConnection,
  };
}
