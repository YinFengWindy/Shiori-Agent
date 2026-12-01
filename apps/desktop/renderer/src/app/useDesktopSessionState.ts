import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { DesktopSessionStateArgs } from "./desktopSessionTypes";
import { fetchRoleSession } from "./desktopSessionProtocol";
import { createDesktopSessionCache } from "./desktopSessionCache";
import { createDesktopSessionSnapshot } from "./desktopSessionSnapshot";
import { createDesktopSessionMessages } from "./desktopSessionMessages";
import { createDesktopRoleList } from "./desktopRoleList";
import { createDesktopRoleNavigation } from "./desktopRoleNavigation";
import { createDesktopChatRetry } from "./desktopChatRetry";
import { useSharedChatSession } from "./useSharedChatSession";
import type { ChatSendRequest } from "../shared/types";
import { compactChatContext, isCompactCommand } from "../chat/chatContextActions";
import { useDesktopChatTurns } from "./useDesktopChatTurns";
import { useDesktopSessionPagination } from "./useDesktopSessionPagination";

/** Composes session cache, navigation, pagination and chat-turn owners. */
export function useDesktopSessionState(args: DesktopSessionStateArgs) {
  const latestCallbacks = useLatestRef({
    applyRoleSnapshot: args.applyRoleSnapshot,
    buildNavigationEntry: args.buildNavigationEntry,
    pushNavigationEntry: args.pushNavigationEntry,
    replaceNavigationEntry: args.replaceNavigationEntry,
  });
  const cache = createDesktopSessionCache(args);
  const turns = useDesktopChatTurns(args);
  const snapshot = createDesktopSessionSnapshot({ ...args, ...cache, ...turns });
  const messages = createDesktopSessionMessages({ ...args, ...cache, ...turns, ...snapshot });
  const shared = useSharedChatSession({ ...args, ...cache, ...turns, ...snapshot });
  const pagination = useDesktopSessionPagination({
    ...args,
    reportError: args.feedback.error,
    updateCommittedActiveSession: snapshot.updateCommittedActiveSession,
  });
  const roleList = createDesktopRoleList({ ...args, ...cache });
  const navigation = createDesktopRoleNavigation({
    ...args, ...cache, ...snapshot, ...pagination, ...roleList, latestCallbacks,
    fetchSession: async (roleId) => ({ error: null, session: await shared.sync(roleId) }),
  });
  const retry = createDesktopChatRetry({ ...args, ...snapshot, ...messages, chat: shared });

  return {
    cacheRoleSession: cache.cacheRoleSession,
    removeCachedRoleSession: cache.removeCachedRoleSession,
    ...roleList,
    fetchRoleSession,
    loadOlderMessages: (sessionKey = args.activeSessionRef.current?.key ?? "") => shared.loadOlder(sessionKey.replace(/^role:/, "")),
    loadMessagesAround: pagination.loadMessagesAround,
    ...navigation,
    clearAllSendingSessions: () => { navigation.invalidatePendingNavigation(); shared.reset(); turns.clearAllSendingSessions(); },
    clearSessionSending: turns.clearSessionSending,
    isCurrentChatTurn: turns.isCurrentChatTurn,
    isLatestChatTurn: turns.isLatestChatTurn,
    isChatTurnCancelling: turns.isChatTurnCancelling,
    completeChatTurn: (key: string, turnId: string) => { shared.complete(key.replace(/^role:/, ""), turnId); turns.completeChatTurn(key, turnId); },
    ...snapshot,
    appendSessionErrorMessage: messages.appendSessionErrorMessage,
    sendMessage: async (request: ChatSendRequest) => {
      const roleId = args.activeRoleIdRef.current;
      if (isCompactCommand(request.content)) {
        try { await compactChatContext(roleId); } catch (error) { args.feedback.error(String(error)); }
        return false;
      }
      return shared.send(roleId, request);
    },
    ...retry,
    cancelChatTurn: (_sessionKey: string, roleId: string) => shared.cancel(roleId),
    receiveChatEvent: shared.receive,
    resetSharedChat: () => { navigation.invalidatePendingNavigation(); shared.reset(); },
  };
}
