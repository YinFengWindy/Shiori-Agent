import type { ChatMessageReference } from "../shared/types";
import { useClientHost } from "../platform/ClientHost";
import type { ChatRole, ChatSession } from "../shared/types";
import React, { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChatComposer } from "./ChatComposer";
import { getChatDraftKey, updateChatDraft } from "./chatDraftStore";
import { chatComposerBottomOffsetPx } from "./chatComposerLayout";
import { ChatEmptyState } from "./ChatEmptyState";
import { ChatHeader } from "./ChatHeader";
import { ChatMessageContextMenu } from "./ChatMessageContextMenu";
import { ChatMessageList } from "./ChatMessageList";
import {
  getChatMessageActionAvailability,
  getChatMessageCopyText,
  getChatMessageReplyContent,
} from "./chatMessageActions";
import { findRetryableChatErrorKey } from "./chatFailedTurn";
import { getChatMessageReactKey } from "./chatMessageIdentity";
import type { ReactNode } from "react";
import { useChatSidebar, type ChatSidebarComposition } from "./useChatSidebar";
export type { ChatSidebarComposition, ChatSidebarMode } from "./useChatSidebar";
import {
  shouldAutoScrollOnNewMessage,
} from "./chatAutoScroll";
import { shouldLoadOlderChatMessagesAfterSessionRestore } from "./chatMessagePaginationState";
import { summarizeChatReplyContent } from "./chatComposerState";
import { ChatScrollToBottomButton } from "./ChatScrollToBottomButton";
import { ChatSurfaceBackdrop } from "./ChatSurfaceBackdrop";
import { useChatBackdropMotion } from "./useChatBackdropMotion";
import { useChatMessageContextMenu } from "./useChatMessageContextMenu";
import { useChatMessageEnterKeys } from "./useChatMessageEnterKeys";
import { useChatMessagePagination } from "./useChatMessagePagination";
import { useChatBottomFollow } from "./useChatBottomFollow";
import {
  type ChatMessageNavigationScroller,
  useChatScrollController,
} from "./useChatScrollController";
import {
  useLatestRef,
  type SessionMessage
} from "@yinfengwindy/shiori-sdk";
import { useConversationVisibility, type ReportRead, type ReportViewing } from "./useConversationVisibility";
import { useWindowActivity } from "../shared/useWindowActivity";
import type { ChatSendRequest } from "../shared/types";

import type { ChatSessionScrollState } from "./chatScrollController";

export type ChatSurfaceProps = {
  /** Keep the reading position when a route unmounts the message list. */
  sessionScrollStates?: Map<string, ChatSessionScrollState>;
  headerActions?: ReactNode;
  overlay?: ReactNode;
  composerLeading?: ReactNode;
  composerTrailing?: ReactNode;
  onComposerCommand?: (content: string) => Promise<boolean>;
  sidebar?: ChatSidebarComposition;
  activeRole: ChatRole | null;
  activeRoleId: string;
  activeSession: ChatSession | null;
  bridgeReady: boolean;
  conversationEndRef: React.RefObject<HTMLDivElement | null>;
  headerTitle: string;
  highlightedMessageKey: string;
  onMessageNavigationTargetMounted?: (
    messageKey: string,
    target: HTMLElement,
    scrollToMessage: ChatMessageNavigationScroller,
  ) => void;
  sending: boolean;
  cancelling: boolean;
  visibleIllustrationUrl: string;
  windowVisible: boolean;
  /** Transport adapters are provided by the shell, never inferred from a chat selection. */
  reportViewing?: ReportViewing;
  reportRead?: ReportRead;
  onOpenChatImagePreview: (target: { historyKey: string }) => void;
  onOpenRoleDetail?: () => void;
  onJumpToMessage: (target: ChatMessageReference) => void;
  onBeginAttachmentDrag?: (path: string) => void;
  onCopyMessage: (content: string) => void;
  onSendMessage: (request: ChatSendRequest) => Promise<boolean>;
  onCancelChat: () => void;
  /** Re-sends the user message of the failed turn ending in this error row (render key). */
  onRetryFailedTurn: (errorKey: string) => void;
  onLoadOlderMessages: (sessionKey: string) => Promise<boolean>;
};

const emptySessionMessages: SessionMessage[] = [];

/** Room kept between the composer's top and the newest message when scrolled to the bottom. */
const composerClearanceGapPx = 24;

/** Renders the active role chat header, conversation messages, and composer. */
export function ChatSurface({
  headerActions, overlay, composerLeading, composerTrailing, onComposerCommand, sidebar,
  sessionScrollStates,
  activeRole,
  activeRoleId,
  activeSession,
  bridgeReady,
  conversationEndRef,
  headerTitle,
  highlightedMessageKey,
  onMessageNavigationTargetMounted,
  sending,
  cancelling,
  visibleIllustrationUrl,
  windowVisible, reportViewing, reportRead,
  onOpenChatImagePreview,
  onOpenRoleDetail,
  onJumpToMessage,
  onBeginAttachmentDrag,
  onCopyMessage,
  onSendMessage,
  onCancelChat,
  onRetryFailedTurn,
  onLoadOlderMessages,
}: ChatSurfaceProps) {
  const { visible: visualsActive, focused: windowFocused } = useWindowActivity();
  const chatColumnRef = useRef<HTMLDivElement | null>(null);
  const conversationPanelRef = useRef<HTMLElement | null>(null);
  const conversationListRef = useRef<HTMLDivElement | null>(null);
  useConversationVisibility({ list: conversationListRef, roleId: activeRoleId, session: activeSession,
    visible: windowVisible && visualsActive && windowFocused, reportViewing, reportRead });
  const previousMessageCountRef = useRef(0);
  const previousLastMessageContentRef = useRef("");
  const highlightedMessageKeyRef = useLatestRef(highlightedMessageKey);
  const messageContextMenu = useChatMessageContextMenu();
  const host = useClientHost();
  const draftKey = getChatDraftKey(activeRoleId, host.draftScope);
  const [conversationPaneHeight, setConversationPaneHeight] = useState(0);
  const sessionMessages = activeSession?.messages ?? emptySessionMessages;
  const currentLastMessageContent = sessionMessages.at(-1)?.content ?? "";
  const enteringMessageKeys = useChatMessageEnterKeys(activeSession?.key ?? "", sessionMessages);
  const retryableMessageKey = useMemo(() => findRetryableChatErrorKey(sessionMessages), [sessionMessages]);
  const {
    visibleMessageWindow,
    canLoadOlderMessages,
    loading: loadingOlderMessages,
    maybeLoadOlderMessages,
  } = useChatMessagePagination({
    activeSession,
    conversationListRef,
    highlightedMessageKey,
    loadOlderMessages: onLoadOlderMessages,
  });
  const {
    isAutoScrollingRef,
    restoreSessionScroll,
    cancelScroll,
    scrollToBottom,
    scrollToMessage,
  } = useChatScrollController({
    sessionScrollStates,
    conversationListRef,
    sessionKey: activeSession?.key ?? "",
  });
  const handleMessageNavigationTargetMounted = useCallback((messageKey: string, target: HTMLElement) => {
    onMessageNavigationTargetMounted?.(messageKey, target, scrollToMessage);
  }, [onMessageNavigationTargetMounted, scrollToMessage]);
  const { stickToBottomRef, scrollState, scrollConversationToBottom, handleChatContentSizeChange } = useChatBottomFollow({
    conversationListRef,
    isAutoScrollingRef,
    sessionKey: activeSession?.key ?? "",
    highlightedMessageKey,
    scrollToBottom,
    cancelScroll,
    maybeLoadOlderMessages,
  });
  const resetConversationForSession = useEffectEvent(() => {
    const sessionKey = activeSession?.key ?? "";
    previousMessageCountRef.current = activeSession?.messages.length ?? 0;
    previousLastMessageContentRef.current = activeSession?.messages.at(-1)?.content ?? "";
    const hasPendingMessageNavigation = Boolean(highlightedMessageKeyRef.current);
    const container = conversationListRef.current;
    if (hasPendingMessageNavigation) {
      stickToBottomRef.current = false;
      return;
    }
    if (!container) return;
    const restoredSessionScroll = restoreSessionScroll(sessionKey);
    if (restoredSessionScroll) {
      stickToBottomRef.current = restoredSessionScroll.wasAtBottom;
      if (shouldLoadOlderChatMessagesAfterSessionRestore({
        scrollTop: container.scrollTop,
        restoredWasAtBottom: restoredSessionScroll.wasAtBottom,
        canLoadOlderMessages,
        loading: loadingOlderMessages,
      })) {
        maybeLoadOlderMessages(container.scrollTop, false);
      }
      return;
    }
    stickToBottomRef.current = true;
    scrollConversationToBottom("auto");
  });

  // The composer's max height follows the pane it floats in.
  useEffect(() => {
    const panel = conversationPanelRef.current;
    if (!panel || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => {
      setConversationPaneHeight((current) => current === panel.clientHeight ? current : panel.clientHeight);
    });
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    resetConversationForSession();
  }, [activeSession?.key]);

  useEffect(() => {
    const currentMessageCount = activeSession?.messages.length ?? 0;
    const previousMessageCount = previousMessageCountRef.current;
    const previousLastMessageContent = previousLastMessageContentRef.current;
    previousMessageCountRef.current = currentMessageCount;
    previousLastMessageContentRef.current = currentLastMessageContent;
    if (!shouldAutoScrollOnNewMessage({
      currentMessageCount,
      previousMessageCount,
      lastMessageContent: currentLastMessageContent,
      previousLastMessageContent,
      highlightedMessageKey,
      sending,
      wasAtBottom: stickToBottomRef.current,
    })) {
      return;
    }
    scrollConversationToBottom("auto");
  }, [activeSession?.messages.length, currentLastMessageContent, highlightedMessageKey, scrollConversationToBottom, sending, stickToBottomRef]);

  const renderHeavyVisuals = visualsActive && windowVisible;
  const sidebarView = useChatSidebar(sidebar, activeSession?.key ?? "", renderHeavyVisuals);
  const showSidebarImages = sidebarView.showImages;
  const hasIllustration = Boolean(visibleIllustrationUrl) && renderHeavyVisuals;
  const backdropMotion = useChatBackdropMotion({
    surfaceRef: chatColumnRef,
    foregroundRef: conversationPanelRef,
    hasBackdrop: hasIllustration,
    windowActive: windowFocused,
  });
  const showScrollToBottom = scrollState.isScrollable && !scrollState.isAtBottom;
  const canOpenRoleDetail = Boolean(activeRole && activeRoleId && onOpenRoleDetail);
  const detailRole = canOpenRoleDetail ? activeRole : null;
  const showEmptyState = Boolean(activeRole && activeSession && !sessionMessages.length && !canLoadOlderMessages);

  const handleScrollToBottom = () => {
    scrollConversationToBottom("smooth");
    stickToBottomRef.current = true;
  };

  const handleOpenChatImagePreview = useCallback((historyKey: string) => {
    showSidebarImages();
    onOpenChatImagePreview({ historyKey });
  }, [onOpenChatImagePreview, showSidebarImages]);

  const handleOpenRoleDetail = useCallback(() => {
    if (!canOpenRoleDetail) return;
    onOpenRoleDetail?.();
  }, [canOpenRoleDetail, onOpenRoleDetail]);

  // The list's bottom spacer and the scroll-to-bottom button track the
  // composer's live height (it grows with the draft, quote and attachments);
  // a follower stays pinned to the newest message while it grows.
  const handleComposerHeightChange = useCallback((height: number) => {
    const panel = conversationPanelRef.current;
    if (!panel) return;
    panel.style.setProperty("--chat-composer-height", `${height}px`);
    panel.style.setProperty("--chat-composer-clearance", `${height + chatComposerBottomOffsetPx + composerClearanceGapPx}px`);
    if (stickToBottomRef.current) scrollConversationToBottom("auto");
  }, [scrollConversationToBottom, stickToBottomRef]);

  const handleCopyMessage = useCallback((message: SessionMessage) => {
    onCopyMessage(getChatMessageCopyText(message));
  }, [onCopyMessage]);

  const handleQuoteMessage = useCallback((message: SessionMessage, messageKey: string, sender: string) => {
    const content = getChatMessageReplyContent(message);
    // Authorization scopes namespace drafts; the session still belongs to its role.
    if (!content || !draftKey || activeSession?.key !== `role:${activeRoleId}`) return;
    updateChatDraft(draftKey, (current) => ({ ...current, replyTarget: {
      messageId: message.id ?? "",
      ...(!message.id ? { messageKey } : {}),
      content,
      sender,
      preview: summarizeChatReplyContent(content),
    } }));
  }, [activeRoleId, activeSession?.key, draftKey]);

  const handlePickSuggestion = useCallback((text: string) => {
    updateChatDraft(draftKey, (current) => ({ ...current, content: text }));
    chatColumnRef.current?.querySelector("textarea")?.focus();
  }, [draftKey]);

  const contextMenuState = messageContextMenu.menu;
  const contextMenuRenderKey = contextMenuState
    ? getChatMessageReactKey(contextMenuState.message, sessionMessages.indexOf(contextMenuState.message))
    : "";

  return (
    <section className="chat-surface relative grid h-full min-h-0 grid-cols-[minmax(0,1fr)_auto] overflow-hidden bg-gradient-app bg-fixed">
      {sidebarView.toggle}
      {contextMenuState ? (
        <ChatMessageContextMenu
          menu={contextMenuState}
          menuRef={messageContextMenu.menuRef}
          availability={getChatMessageActionAvailability(contextMenuState.message, {
            sending,
            retryable: contextMenuRenderKey === retryableMessageKey,
          })}
          onCopy={() => {
            handleCopyMessage(contextMenuState.message);
            messageContextMenu.close();
          }}
          onQuote={() => {
            handleQuoteMessage(contextMenuState.message, contextMenuState.messageKey, contextMenuState.sender);
            messageContextMenu.close();
          }}
          onRetry={() => {
            onRetryFailedTurn(contextMenuRenderKey);
            messageContextMenu.close();
          }}
          onClose={messageContextMenu.close}
        />
      ) : null}
      <div ref={chatColumnRef} className="relative grid h-full min-h-0 grid-rows-chat overflow-hidden">
      {hasIllustration ? (
        <ChatSurfaceBackdrop
          url={visibleIllustrationUrl}
          resetKey={activeRoleId}
          parallaxRef={backdropMotion.parallaxRef}
          motion={backdropMotion.motion}
          paused={backdropMotion.paused}
        />
      ) : null}
      <ChatHeader
        activeRole={activeRole}
        detailRole={detailRole}
        title={headerTitle}
        typing={sending}
        actions={headerActions}
        onOpenRoleDetail={handleOpenRoleDetail}
      />
      <section ref={conversationPanelRef} className="conversation-panel relative z-[1] h-full min-h-0 overflow-hidden bg-transparent" data-chat-conversation="">
        <ChatMessageList
          activeRole={activeRole}
          sessionKey={activeSession?.key ?? ""}
          conversationEndRef={conversationEndRef}
          conversationListRef={conversationListRef}
          highlightedMessageKey={highlightedMessageKey}
          onMessageNavigationTargetMounted={handleMessageNavigationTargetMounted}
          isAutoScrollingRef={isAutoScrollingRef}
          visibleMessageWindow={visibleMessageWindow}
          enteringKeys={enteringMessageKeys}
          retryableKey={retryableMessageKey}
          sending={sending}
          onBeginAttachmentDrag={onBeginAttachmentDrag}
          onContentSizeChange={handleChatContentSizeChange}
          onJumpToMessage={onJumpToMessage}
          onOpenContextMenu={messageContextMenu.open}
          onOpenImagePreview={handleOpenChatImagePreview}
          onRetryMessage={onRetryFailedTurn}
        />
        {showEmptyState && activeRole ? (
          <ChatEmptyState role={activeRole} onPickSuggestion={handlePickSuggestion} />
        ) : null}
        {showScrollToBottom ? <ChatScrollToBottomButton onClick={handleScrollToBottom} /> : null}
        <ChatComposer
          leadingActions={composerLeading}
          trailingActions={composerTrailing}
          onCommand={onComposerCommand}
          activeRoleId={activeRoleId}
          sessionKey={activeSession?.key ?? ""}
          bridgeReady={bridgeReady}
          sending={sending}
          cancelling={cancelling}
          paneHeight={conversationPaneHeight}
          onSendMessage={onSendMessage}
          onCancelChat={onCancelChat}
          onJumpToMessage={onJumpToMessage}
          onHeightChange={handleComposerHeightChange}
        />
      </section>
      {overlay}
      </div>
      {sidebarView.panel}
    </section>
  );
}
