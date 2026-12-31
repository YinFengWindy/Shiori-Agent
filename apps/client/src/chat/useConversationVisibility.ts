import { useEffect, useRef, type RefObject } from "react";
import { useLatestRef, type SessionMessage } from "@yinfengwindy/shiori-sdk";
import type { ChatSession } from "../shared/types";

/** Platforms suppress an open chat independently of which committed row is actually in view. */
export type ConversationView = { roleId: string; sessionKey: string };
export type ReportViewing = (view: ConversationView | null) => void;
export type ReportRead = (roleId: string, sessionKey: string, message: SessionMessage) => void;

type Viewport = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

function exposed(target: Element, rect: DOMRect, viewport: Viewport) {
  const left = Math.max(rect.left, viewport.left), top = Math.max(rect.top, viewport.top);
  const width = Math.min(rect.right, viewport.right) - left;
  const height = Math.min(rect.bottom, viewport.bottom) - top;
  // Require half of a small fragment, capped at 12 CSS pixels for large images and long lines.
  if (width <= 0 || height <= 0 || width < Math.min(12, rect.width / 2) || height < Math.min(12, rect.height / 2)) return false;
  return document.elementFromPoint(left + width / 2, top + height / 2) === target
    && target.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) !== false;
}

function hasExposedContent(row: HTMLElement, viewport: Viewport) {
  const targets = row.querySelectorAll<HTMLElement>("[data-message-read]");
  for (let index = 0; index < targets.length; index++) {
    const content = targets[index];
    if (content.dataset.messageRead !== "text") {
      if (exposed(content, content.getBoundingClientRect(), viewport)) return true;
      continue;
    }
    // Markdown blocks can span blank lines or be much wider than the actual reply.
    // Only hit-test rendered text fragments, never the bubble, its padding or the row.
    const walker = document.createTreeWalker(content, window.NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || !node.textContent?.trim() || parent.closest(".chat-code-block > div")) continue;
      range.selectNodeContents(node);
      const fragments = range.getClientRects();
      for (let i = 0; i < fragments.length; i++) if (exposed(parent, fragments[i], viewport)) return true;
    }
  }
  return false;
}

/** Virtualization mounts overscan and navigation targets outside the viewport. Never read by mount alone. */
export function useConversationVisibility(options: {
  list: RefObject<HTMLDivElement | null>; roleId: string; session: ChatSession | null; visible: boolean;
  reportViewing?: ReportViewing; reportRead?: ReportRead;
}) {
  const { list, roleId, session, visible, reportViewing, reportRead } = options;
  const sessionKey = session?.key;
  const latest = useLatestRef(session);
  const recheck = useRef<(() => void) | null>(null);
  const tail = session?.messages.at(-1);
  useEffect(() => { recheck.current?.(); }, [tail?.id, tail?.streaming, tail?.seq]);
  useEffect(() => {
    const container = list.current;
    if (!container || !visible || !roleId || sessionKey !== `role:${roleId}` || typeof document.elementFromPoint !== "function") return;
    const view = { roleId, sessionKey };
    const screen = window.visualViewport;
    let frame = 0, wasViewing = false;
    const sample = (renew = false) => {
      const current = latest.current;
      if (!current || current.key !== sessionKey) return;
      const bounds = container.getBoundingClientRect();
      const x = bounds.left + bounds.width / 2;
      const top = Math.max(0, bounds.top), bottom = Math.min(window.innerHeight, bounds.bottom);
      const viewing = !document.hidden && document.hasFocus() && bottom > top && bounds.width > 0
        && container.contains(document.elementFromPoint(x, top + (bottom - top) / 3));
      if (wasViewing !== viewing || (viewing && renew)) reportViewing?.(viewing ? view : null);
      wasViewing = viewing;
      if (!viewing || !reportRead) return;
      // On mobile the keyboard can shrink the visual viewport without resizing the list.
      const left = screen?.offsetLeft ?? 0, upper = screen?.offsetTop ?? 0;
      const viewport = {
        left: Math.max(bounds.left, left), right: Math.min(bounds.right, left + (screen?.width ?? window.innerWidth)),
        top: Math.max(top, upper), bottom: Math.min(bottom, upper + (screen?.height ?? window.innerHeight)),
      };
      const rows = container.querySelectorAll<HTMLElement>("article[data-message-key]");
      for (let i = rows.length - 1; i >= 0; i--) {
        const row = rows[i];
        const rect = row.getBoundingClientRect();
        if (rect.bottom <= viewport.top || rect.top >= viewport.bottom || rect.height <= 0) continue;
        const message = current.messages.find(item => item.id === row.dataset.messageKey);
        if (message?.role !== "assistant" || message.streaming || message.seq === undefined || !message.timestamp) continue;
        if (!hasExposedContent(row, viewport)) continue;
        reportRead(roleId, sessionKey, message);
        break;
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; sample(); });
    };
    recheck.current = schedule;
    const changes = new MutationObserver(schedule);
    changes.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-message-key", "data-message-read"] });
    const size = new ResizeObserver(schedule);
    size.observe(container);
    if (container.firstElementChild) size.observe(container.firstElementChild);
    screen?.addEventListener("resize", schedule);
    screen?.addEventListener("scroll", schedule);
    container.addEventListener("animationend", schedule);
    container.addEventListener("scroll", schedule, { passive: true });
    const refresh = window.setInterval(() => sample(true), 5000);
    schedule();
    return () => {
      recheck.current = null;
      changes.disconnect(); size.disconnect();
      cancelAnimationFrame(frame);
      window.clearInterval(refresh);
      screen?.removeEventListener("resize", schedule);
      screen?.removeEventListener("scroll", schedule);
      container.removeEventListener("animationend", schedule);
      container.removeEventListener("scroll", schedule);
      if (wasViewing) reportViewing?.(null);
    };
  }, [list, latest, roleId, sessionKey, visible, reportRead, reportViewing]);
}
