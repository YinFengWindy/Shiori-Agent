import { useEffect, useRef, type RefObject } from "react";
import { useLatestRef, type SessionMessage } from "@yinfengwindy/shiori-sdk";
import type { ChatSession } from "../shared/types";

/** Platforms suppress an open chat independently of which committed row is actually in view. */
export type ConversationView = { roleId: string; sessionKey: string };
export type ReportViewing = (view: ConversationView | null) => void;
export type ReportRead = (roleId: string, sessionKey: string, message: SessionMessage) => void;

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
      const rows = container.querySelectorAll<HTMLElement>("article[data-message-key]");
      for (let i = rows.length - 1; i >= 0; i--) {
        const row = rows[i];
        const rect = row.getBoundingClientRect();
        const y = (Math.min(bottom, rect.bottom) + Math.max(top, rect.top)) / 2;
        if (rect.bottom <= top || rect.top >= bottom || rect.height <= 0 || !row.contains(document.elementFromPoint(x, y))) continue;
        const message = current.messages.find(item => item.id === row.dataset.messageKey);
        if (message?.role !== "assistant" || message.streaming || message.seq === undefined || !message.timestamp) continue;
        reportRead(roleId, sessionKey, message);
        break;
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; sample(); });
    };
    recheck.current = schedule;
    const changes = new MutationObserver(schedule);
    changes.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-message-key"] });
    const size = new ResizeObserver(schedule);
    size.observe(container);
    if (container.firstElementChild) size.observe(container.firstElementChild);
    container.addEventListener("scroll", schedule, { passive: true });
    const refresh = window.setInterval(() => sample(true), 5000);
    schedule();
    return () => {
      recheck.current = null;
      changes.disconnect(); size.disconnect();
      cancelAnimationFrame(frame);
      window.clearInterval(refresh);
      container.removeEventListener("scroll", schedule);
      if (wasViewing) reportViewing?.(null);
    };
  }, [list, latest, roleId, sessionKey, visible, reportRead, reportViewing]);
}
