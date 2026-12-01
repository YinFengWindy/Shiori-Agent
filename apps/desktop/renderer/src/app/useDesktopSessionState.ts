import { useLatestRef, type SessionPayload } from "@yinfengwindy/shiori-sdk";
import type { DesktopSessionStateArgs } from "./desktopSessionTypes";
import { createDesktopRoleNavigation } from "./desktopRoleNavigation";
import type { ChatSendRequest } from "../shared/types";
import { compactChatContext, isCompactCommand } from "../chat/chatContextActions";
import { useDesktopSessionPagination } from "./useDesktopSessionPagination";

/** Adapts desktop navigation and remaining private actions to one shared business store. */
export function useDesktopSessionState(args: DesktopSessionStateArgs) {
  const { store, activeRoleIdRef } = args;
  const latestCallbacks = useLatestRef({
    applyRoleSnapshot: args.applyRoleSnapshot,
    buildNavigationEntry: args.buildNavigationEntry,
    pushNavigationEntry: args.pushNavigationEntry,
    replaceNavigationEntry: args.replaceNavigationEntry,
  });
  const pagination = useDesktopSessionPagination({
    store, activeRoleIdRef, reportError: args.feedback.error,
  });
  const navigation = createDesktopRoleNavigation({ ...args, ...pagination, latestCallbacks });

  return {
    removeCachedRoleSession: store.removeRole,
    loadRolesFromBridge: store.refreshRoles,
    loadOlderMessages: (sessionKey = store.readSession(activeRoleIdRef.current)?.key ?? "") => store.loadOlder(sessionKey.replace(/^role:/, "")),
    loadMessagesAround: pagination.loadMessagesAround,
    ...navigation,
    updateCommittedActiveSession: (updater: (current: SessionPayload | null) => SessionPayload | null) => {
      store.updateSession(activeRoleIdRef.current, updater);
    },
    sendMessage: async (request: ChatSendRequest) => {
      const roleId = activeRoleIdRef.current;
      if (isCompactCommand(request.content)) {
        try { await compactChatContext(roleId); } catch (error) { args.feedback.error(String(error)); }
        return false;
      }
      return store.send(roleId, request);
    },
    retryFailedChatTurn: (errorKey: string) => store.retry(activeRoleIdRef.current, errorKey),
    cancelChatTurn: (_sessionKey: string, roleId: string) => store.cancel(roleId),
    receiveChatEvent: store.receive,
    resetSharedChat: () => {
      navigation.invalidatePendingNavigation();
      pagination.invalidateSessionPagination();
      store.disconnect();
    },
    connectSharedChat: store.resetConnection,
  };
}
