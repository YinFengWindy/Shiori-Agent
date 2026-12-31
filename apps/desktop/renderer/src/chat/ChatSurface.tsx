import { type ComponentProps, type PointerEvent } from "react";
import { ChatSurface as SharedChatSurface, type ChatSidebarMode } from "../../../../client/src/chat/ChatSurface";
import type { ReportViewing } from "../../../../client/src/chat/useConversationVisibility";
import { useClientConversation, type ClientConversation } from "../../../../client/src/application/useClientConversation";
import type { ClientEditorIdentity } from "../../../../client/src/navigation/ClientNavigation";
import type { PhoneWorkspaceOwner } from "../../../../client/src/phone/phoneWorkspace";
import { PhoneToggle } from "../phone/PhoneToggle";
import { PhonePanel } from "../phone/PhonePanel";
import { ChatRightSidebar } from "./ChatRightSidebar";
import { useRoleTasks, type useRoleTasksController } from "../../../../client/src/tasks/useRoleTasks";
import { ChatModelMenu } from "./ChatModelMenu";
import { ChatContextRing } from "./ChatContextRing";
import { useChatContext } from "../../../../client/src/chat/useChatContext";
import { mascotFeedback } from "../shared/mascot/mascotFeedback";
import { isCompactCommand } from "./chatContextActions";

type Props = Omit<ComponentProps<typeof SharedChatSurface>, "activeRole" | "activeSession" | "sending" | "cancelling" | "onSendMessage" | "onCancelChat" | "onRetryFailedTurn" | "onLoadOlderMessages" | "sidebar"> & {
  tasksOwner: ReturnType<typeof useRoleTasksController>;
  phoneOwner: PhoneWorkspaceOwner;
  phoneOpen: boolean;
  retainedPhonePeers(): readonly ClientEditorIdentity[];
  onTogglePhone(): void;
  onPhoneClosed(): void;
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
  const tasks = useRoleTasks({ owner: props.tasksOwner, activeRoleId: props.activeRoleId, bridgeReady: props.bridgeReady, enabled: props.windowVisible && mode === "tasks" && !props.chatLatestImageSidebarCollapsed });
  return <ChatRightSidebar loading={props.chatImagesLoading} canGoToNextImage={props.chatLatestImagePosition < props.chatLatestImageSidebarCount}
    canGoToPreviousImage={props.chatLatestImagePosition > 1} currentMood={props.currentMood} imagePath={props.chatLatestImagePath}
    mode={mode} moodIllustrationUrl={props.moodIllustrationUrl} moodUpdatedAt={props.moodUpdatedAt}
    moodScope={props.activeRoleId + "|" + chat.session?.key} renderHeavyVisuals={visuals} roleId={props.activeRoleId}
    roleSelfView={props.roleSelfView} tasks={tasks.tasks} taskError={tasks.error} cancellingTaskKey={tasks.cancellingTaskKey} unknownTaskKeys={tasks.unknownTaskKeys} taskNotice={tasks.notice}
    onClearTaskError={tasks.clearError} onCancelTask={tasks.cancel} onGoToNextImage={props.onGoToNextChatImage}
    onGoToPreviousImage={props.onGoToPreviousChatImage} onOpenImageLightbox={props.onOpenChatImageLightbox} />;
}

// Resolve preload only when the mounted view publishes its lease, never during static rendering.
const reportViewing: ReportViewing = view => window.miraDesktop.notifications.setViewing(view);

/** Compose native and plugin controls around the shared conversation owner. */
export function ChatSurface(props: Props) {
  const chat = useClientConversation({ roleId: props.activeRoleId, ready: props.bridgeReady, visible: props.windowVisible });
  const context = useChatContext(props.activeRoleId, chat.session?.key ?? "", props.bridgeReady, chat.sending, result => {
    if (result.success) mascotFeedback.success(result.message);
    else mascotFeedback.error(result.message, { detail: result.detail });
  });
  return <SharedChatSurface {...props} reportRead={chat.reportRead} reportViewing={reportViewing} activeRole={chat.role} activeSession={chat.session} sending={chat.sending} cancelling={chat.cancelling}
    onSendMessage={chat.send} onCancelChat={() => void chat.cancel()} onRetryFailedTurn={key => void chat.retry(key)} onLoadOlderMessages={chat.loadOlder}
    sidebar={{ collapsed: props.chatLatestImageSidebarCollapsed, width: props.chatLatestImageSidebarWidth,
      animating: props.chatLatestImageSidebarAnimating, resizing: props.chatLatestImageSidebarResizing,
      imageCount: props.chatLatestImageSidebarCount, hasStatus: Boolean(props.currentMood || props.moodIllustrationUrl || props.roleSelfView),
      statusKey: `${props.currentMood}|${props.moodUpdatedAt}|${props.roleSelfView}`,
      onResize: props.onBeginChatLatestImageSidebarResize, onToggle: props.onToggleChatLatestImageSidebar,
      render: (mode, visuals) => <DesktopSidebar props={props} chat={chat} mode={mode} visuals={visuals} /> }}
    headerActions={chat.role ? <PhoneToggle open={props.phoneOpen} onToggle={props.onTogglePhone} className={props.chatLatestImageSidebarCollapsed ? "mr-7" : undefined} /> : null}
    overlay={props.phoneOpen && chat.role ? <div className="pointer-events-none absolute inset-0 z-[4] col-start-1 row-start-2 p-4"><PhonePanel key={chat.role.id} role={chat.role} owner={props.phoneOwner} retainedEditors={props.retainedPhonePeers} onClose={props.onPhoneClosed} /></div> : null}
    composerLeading={<ChatModelMenu onOpenSettings={props.onOpenModelSettings} activeRoleId={props.activeRoleId} bridgeReady={props.bridgeReady} />}
    composerTrailing={<ChatContextRing status={context.status} busy={context.busy} notice={context.notice} unavailable={context.unavailable} onCompact={context.compact} />}
    onComposerCommand={async content => { if (!isCompactCommand(content)) return false; await context.compact(); return true; }} />;
}
