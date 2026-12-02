import React, { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx, sidebarContentMotionClass } from "@yinfengwindy/shiori-sdk";
import { sidebarTrackMotionClass } from "../shared/styles";
import { ChatPanelSegments, ChatPanelToggle } from "./ChatPanelControls";
import { clearViewedChatPanelBadge, emptyChatPanelBadges, markChatPanelUpdates, shouldBadgeChatPanelToggle } from "./chatPanelBadges";

/** The concrete built-in chat sidebar sections. */
export type ChatSidebarMode = "status" | "images" | "tasks";
/** A shell provides a complete sidebar, or omits the feature. */
export type ChatSidebarComposition = {
  collapsed: boolean;
  width: number;
  animating: boolean;
  resizing: boolean;
  imageCount: number;
  hasStatus: boolean;
  statusKey: string;
  onResize(event: React.PointerEvent<HTMLDivElement>): void;
  onToggle(): void;
  render(mode: ChatSidebarMode, visualsActive: boolean): ReactNode;
};

/** Keep sidebar presentation and update badges outside the conversation owner. */
export function useChatSidebar(sidebar: ChatSidebarComposition | undefined, sessionKey: string, visualsActive: boolean) {
  const [mode, setMode] = useState<ChatSidebarMode>(sidebar?.hasStatus ? "status" : "images");
  const [mounted, setMounted] = useState(Boolean(sidebar && !sidebar.collapsed));
  const [badges, setBadges] = useState(emptyChatPanelBadges);
  const previous = useRef({ imageCount: sidebar?.imageCount ?? 0, statusKey: sidebar?.statusKey ?? "" });
  const open = Boolean(sidebar && !sidebar.collapsed);
  const imageCount = sidebar?.imageCount ?? 0, statusKey = sidebar?.statusKey ?? "";
  const selectedMode = mode === "status" && !sidebar?.hasStatus ? "images" : mode;
  const reset = useEffectEvent(() => { previous.current = { imageCount, statusKey }; setBadges(emptyChatPanelBadges); });
  useLayoutEffect(() => { reset(); }, [sessionKey]);
  useEffect(() => {
    if (open) { setMounted(true); return; }
    const timer = window.setTimeout(() => setMounted(false), 240);
    return () => window.clearTimeout(timer);
  }, [open]);
  useEffect(() => {
    const update = { newImage: imageCount > previous.current.imageCount, newThought: Boolean(statusKey) && statusKey !== previous.current.statusKey };
    previous.current = { imageCount, statusKey };
    setBadges(current => clearViewedChatPanelBadge(markChatPanelUpdates(current, update, { open, mode: selectedMode }), { open, mode: selectedMode }));
  }, [imageCount, statusKey, open, selectedMode]);
  const showImages = useCallback(() => setMode("images"), []);
  return {
    showImages,
    toggle: sidebar ? <ChatPanelToggle open={open} badged={shouldBadgeChatPanelToggle(badges, open)} onToggle={sidebar.onToggle} /> : null,
    panel: sidebar ? <div className={cx("relative h-full overflow-hidden border-l border-line-soft bg-gradient-app bg-fixed", sidebar.animating && sidebarTrackMotionClass, sidebar.resizing && !sidebar.animating && "transition-[width] duration-100 ease-out")} style={{ width: sidebar.collapsed ? 0 : sidebar.width }}>
      {!sidebar.collapsed ? <div className="absolute inset-y-0 left-0 z-[3] w-3 -translate-x-1/2 cursor-col-resize before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-line-soft before:content-['']" onPointerDown={sidebar.onResize} /> : null}
      {mounted ? <div className={cx("chat-sidebar-density h-full min-h-0 py-2", sidebarContentMotionClass, sidebar.width <= 200 && "chat-sidebar-narrow", sidebar.collapsed ? "pointer-events-none translate-x-8 pl-0 pr-0 opacity-0" : "translate-x-0 pl-2 pr-2 opacity-100")}>
        <div className="grid h-full min-h-0 grid-rows-[minmax(0,1fr)_auto] gap-2">
          {sidebar.render(selectedMode, visualsActive)}
          <ChatPanelSegments mode={selectedMode} badges={badges} statusAvailable={sidebar.hasStatus} onSelect={setMode} />
        </div>
      </div> : null}
    </div> : null,
  };
}
