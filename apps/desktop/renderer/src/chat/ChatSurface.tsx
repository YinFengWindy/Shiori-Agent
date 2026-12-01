import { useState, type ComponentProps } from "react";
import { ChatSurface as SharedChatSurface, type ChatSidebarMode } from "../../../../client/src/chat/ChatSurface";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { desktopClientHost } from "../client/desktopClientHost";
import { PhoneToggle } from "../phone/PhoneToggle";
import { PhonePanel } from "../phone/PhonePanel";
import { ChatRightSidebar } from "./ChatRightSidebar";
import { useRoleTasks } from "./useRoleTasks";
import { ChatModelMenu } from "./ChatModelMenu";
import { ChatContextRing } from "./ChatContextRing";
import { useChatContext } from "./useChatContext";
import { isCompactCommand } from "./chatContextActions";
import type { RoleRecord } from "@yinfengwindy/shiori-sdk";
type Props = Omit<ComponentProps<typeof SharedChatSurface>, "activeRole"> & {
    activeRole: RoleRecord | null;
};
function DesktopSidebar({ props, mode, visuals }: {
    props: Props;
    mode: ChatSidebarMode;
    visuals: boolean;
}) {
    const tasks = useRoleTasks({ activeRoleId: props.activeRoleId, bridgeReady: props.bridgeReady, enabled: mode === "tasks" && !props.chatLatestImageSidebarCollapsed });
    return <ChatRightSidebar canGoToNextImage={props.chatLatestImagePosition < props.chatLatestImageSidebarCount} canGoToPreviousImage={props.chatLatestImagePosition > 1} currentMood={props.currentMood} imagePath={props.chatLatestImagePath} mode={mode} moodIllustrationUrl={props.moodIllustrationUrl} moodUpdatedAt={props.moodUpdatedAt} moodScope={props.activeRoleId + "|" + props.activeSession?.key} renderHeavyVisuals={visuals} roleId={props.activeRoleId} roleSelfView={props.roleSelfView} tasks={tasks.tasks} taskError={tasks.error} cancellingTaskId={tasks.cancellingTaskId} onClearTaskError={tasks.clearError} onCancelTask={tasks.cancel} onGoToNextImage={props.onGoToNextChatImage} onGoToPreviousImage={props.onGoToPreviousChatImage} onOpenImageLightbox={props.onOpenChatImageLightbox}/>;
}
/** Desktop-only controls compose into the same chat used by the browser. */
export function ChatSurface(props: Props) {
    const [phoneOpen, setPhoneOpen] = useState(false);
    const context = useChatContext(props.activeRoleId, props.activeSession?.key ?? "", props.bridgeReady, props.sending);
    return <ClientHostProvider host={desktopClientHost}><SharedChatSurface {...props} headerActions={props.activeRole ? <PhoneToggle open={phoneOpen} onToggle={() => setPhoneOpen(v => !v)} className={props.chatLatestImageSidebarCollapsed ? "mr-7" : undefined}/> : null} overlay={phoneOpen && props.activeRole ? <div className="pointer-events-none absolute inset-0 z-[4] col-start-1 row-start-2 p-4"><PhonePanel key={props.activeRole.id} role={props.activeRole}/></div> : null} composerLeading={<ChatModelMenu activeRoleId={props.activeRoleId} bridgeReady={props.bridgeReady}/>} composerTrailing={<ChatContextRing status={context.status} busy={context.busy} notice={context.notice} unavailable={context.unavailable} onCompact={context.compact}/>} onComposerCommand={async (content) => { if (!isCompactCommand(content))
        return false; await context.compact(); return true; }} renderSidebar={(mode, visuals) => <DesktopSidebar props={props} mode={mode} visuals={visuals}/>}/></ClientHostProvider>;
}
