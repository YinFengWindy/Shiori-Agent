import { useState, type ComponentProps, type PointerEvent } from "react";
import { ChatSurface as SharedChatSurface, type ChatSidebarMode } from "../../../../client/src/chat/ChatSurface";
import { useClientConversation, type ClientConversation } from "../../../../client/src/application/useClientConversation";
import { useClientOverlay } from "../../../../client/src/navigation/ClientNavigation";
import { PhoneToggle } from "../phone/PhoneToggle";
import { PhonePanel } from "../phone/PhonePanel";
import { ChatRightSidebar } from "./ChatRightSidebar";
import { useRoleTasks } from "./useRoleTasks";
import { ChatModelMenu } from "./ChatModelMenu";
import { ChatContextRing } from "./ChatContextRing";
import { useChatContext } from "../../../../client/src/chat/useChatContext";
import { mascotFeedback } from "../shared/mascot/mascotFeedback";
import { isCompactCommand } from "./chatContextActions";

type Props = Omit<ComponentProps<typeof SharedChatSurface>, "activeRole" | "activeSession" | "sending" | "cancelling" | "onSendMessage" | "onCancelChat" | "onRetryFailedTurn" | "onLoadOlderMessages" | "sidebar"> & {
  onOpenModelSettings(): void;
  chatImagesLoading: boolean;
  chatLatestImagePath: string;
  chatLatestImagePosition: number;
  chatLatestImageSidebarAnimating: boolean;
  chatLatestImageSidebarResizing: boolean;
  chatLatestImageSidebarCollapsed: boolean;
  chatLatestImageSidebarCount: number;
  chatLatestImageSidebarWidth: number;
  currentMood: string;
  moodIllustrationUrl: string;
  moodUpdatedAt: string;
  roleSelfView: string;
  onBeginChatLatestImageSidebarResize(event: PointerEvent<HTMLDivElement>): void;
  onToggleChatLatestImageSidebar(): void;
  onGoToNextChatImage(): void;
  onGoToPreviousChatImage(): void;
  onOpenChatImageLightbox(): void;
};

function DesktopSidebar({ props, chat, mode, visuals }: { props: Props; chat: ClientConversation; mode: ChatSidebarMode; visuals: boolean }) {
  const tasks = useRoleTasks({ activeRoleId: props.activeRoleId, bridgeReady: props.bridgeReady, enabled: mode === "tasks" && !props.chatLatestImageSidebarCollapsed });
  return <ChatRightSidebar loading={props.chatImagesLoading} canGoToNextImage={props.chatLatestImagePosition < props.chatLatestImageSidebarCount}
    canGoToPreviousImage={props.chatLatestImagePosition > 1} currentMood={props.currentMood} imagePath={props.chatLatestImagePath}
    mode={mode} moodIllustrationUrl={props.moodIllustrationUrl} moodUpdatedAt={props.moodUpdatedAt}
    moodScope={props.activeRoleId + "|" + chat.session?.key} renderHeavyVisuals={visuals} roleId={props.activeRoleId}
    roleSelfView={props.roleSelfView} tasks={tasks.tasks} taskError={tasks.error} cancellingTaskId={tasks.cancellingTaskId}
    onClearTaskError={tasks.clearError} onCancelTask={tasks.cancel} onGoToNextImage={props.onGoToNextChatImage}
    onGoToPreviousImage={props.onGoToPreviousChatImage} onOpenImageLightbox={props.onOpenChatImageLightbox} />;
}

/** Compose native and plugin controls around the shared conversation owner. */
export function ChatSurface(props: Props) {
  const chat = useClientConversation({ roleId: props.activeRoleId, ready: props.bridgeReady, visible: props.windowVisible });
  const [phoneOpen, setPhoneOpen] = useState(false);
  useClientOverlay(phoneOpen && Boolean(chat.role), { dismiss: () => setPhoneOpen(false) });
  const context = useChatContext(props.activeRoleId, chat.session?.key ?? "", props.bridgeReady, chat.sending, result => {
    if (result.success) mascotFeedback.success(result.message);
    else mascotFeedback.error(result.message, { detail: result.detail });
  });
  return <SharedChatSurface {...props} activeRole={chat.role} activeSession={chat.session} sending={chat.sending} cancelling={chat.cancelling}
    onSendMessage={chat.send} onCancelChat={() => void chat.cancel()} onRetryFailedTurn={key => void chat.retry(key)} onLoadOlderMessages={chat.loadOlder}
    sidebar={{ collapsed: props.chatLatestImageSidebarCollapsed, width: props.chatLatestImageSidebarWidth,
      animating: props.chatLatestImageSidebarAnimating, resizing: props.chatLatestImageSidebarResizing,
      imageCount: props.chatLatestImageSidebarCount, hasStatus: Boolean(props.currentMood || props.moodIllustrationUrl || props.roleSelfView),
      statusKey: `${props.currentMood}|${props.moodUpdatedAt}|${props.roleSelfView}`,
      onResize: props.onBeginChatLatestImageSidebarResize, onToggle: props.onToggleChatLatestImageSidebar,
      render: (mode, visuals) => <DesktopSidebar props={props} chat={chat} mode={mode} visuals={visuals} /> }}
    headerActions={chat.role ? <PhoneToggle open={phoneOpen} onToggle={() => setPhoneOpen(value => !value)} className={props.chatLatestImageSidebarCollapsed ? "mr-7" : undefined} /> : null}
    overlay={phoneOpen && chat.role ? <div className="pointer-events-none absolute inset-0 z-[4] col-start-1 row-start-2 p-4"><PhonePanel key={chat.role.id} role={chat.role} /></div> : null}
    composerLeading={<ChatModelMenu onOpenSettings={props.onOpenModelSettings} activeRoleId={props.activeRoleId} bridgeReady={props.bridgeReady} />}
    composerTrailing={<ChatContextRing status={context.status} busy={context.busy} notice={context.notice} unavailable={context.unavailable} onCompact={context.compact} />}
    onComposerCommand={async content => { if (!isCompactCommand(content)) return false; await context.compact(); return true; }} />;
}
