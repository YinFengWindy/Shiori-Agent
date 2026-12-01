import { useCallback, useEffect, useState } from "react";
import { getChatMessageDomKey } from "../chat/chatMessageIdentity";
import type { ChatMessageNavigationScroller } from "../chat/useChatScrollController";
import type { ChatSession } from "../shared/types";

type NavigationRequest = { scope: string; messageKey: string };

/** Pins a loaded message until the shared list mounts it and finishes scrolling. */
export function useWebMessageNavigation(
  draftScope: string,
  roleId: string,
  session: ChatSession | null,
) {
  const scope = roleId && session?.key === `role:${roleId}`
    ? JSON.stringify([draftScope, session.key])
    : "";
  const [pending, setPending] = useState<NavigationRequest | null>(null);
  const current = pending?.scope === scope ? pending : null;

  // Leaving a role or authorization scope also discards its unfinished navigation.
  useEffect(() => {
    setPending(request => request?.scope === scope ? request : null);
  }, [scope]);

  const jumpToMessage = useCallback((key: string) => {
    const messageKey = key.trim();
    if (!scope || !messageKey || !session?.messages.some((message, index) => (
      getChatMessageDomKey(message, index) === messageKey
    ))) return;
    setPending(request => request?.scope === scope && request.messageKey === messageKey
      ? request
      : { scope, messageKey });
  }, [scope, session]);

  const onMessageNavigationTargetMounted = useCallback((
    messageKey: string,
    target: HTMLElement,
    scrollToMessage: ChatMessageNavigationScroller,
  ) => {
    const request = current;
    if (!request || request.messageKey !== messageKey) return;
    scrollToMessage(target, () => {
      setPending(latest => latest === request ? null : latest);
    });
  }, [current]);

  return {
    highlightedMessageKey: current?.messageKey ?? "",
    jumpToMessage,
    onMessageNavigationTargetMounted,
  };
}
