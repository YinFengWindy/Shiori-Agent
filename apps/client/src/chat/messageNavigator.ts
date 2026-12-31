import type { ClientSessionStore } from "../session/clientSessionStore";
import type { ChatMessageNavigationScroller } from "./useChatScrollController";
import { getChatMessageDomKey } from "./chatMessageIdentity";

/** A persisted target may be fetched; local keys can only address already loaded rows. */
export type MessageNavigationTarget = { roleId: string; messageId?: string; messageKey?: string };
type Intent = MessageNavigationTarget & { token: symbol; scope: string; key: string; retries: number; reading: boolean; accepted: boolean };
/** Guard the whole route change, distinguishing a declined prompt from a failed open. */
export type NavigateMessageRole = (roleId: string, current: () => boolean, onCancelLeave?: () => void) => Promise<boolean>;
/** One intent owner for search, quote and image navigation in either shell. */
export function createMessageNavigator(options: {
  sessions: ClientSessionStore;
  /** Guard the entire role/route/history change, checking current before committing. */
  navigate: NavigateMessageRole;
}) {
  let intent: Intent | null = null;
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;
  let snapshot = { roleId: "", pendingMessageKey: "", highlightedMessageKey: "", error: "" };
  const listeners = new Set<() => void>();
  const publish = (next: typeof snapshot) => { snapshot = next; for (const listener of listeners) listener(); };
  const current = (target: Intent) => intent === target && options.sessions.getSnapshot().scope === target.scope;
  const found = (target: Intent) => options.sessions.readSession(target.roleId)?.messages.some((message,index) => target.messageId ? message.id === target.messageId : getChatMessageDomKey(message,index) === target.key) ?? false;
  function clearTimer() { if (highlightTimer !== undefined) clearTimeout(highlightTimer); highlightTimer = undefined; }
  function cancel() { clearTimer(); intent = null; publish({ roleId: "", pendingMessageKey: "", highlightedMessageKey: "", error: "" }); }
  async function load(target: Intent): Promise<boolean> {
    if (!current(target)) return false;
    target.reading = true;
    try {
      if (!options.sessions.readSession(target.roleId)) await options.sessions.sync(target.roleId);
      if (!current(target)) return false;
      if (found(target)) return true;
      if (!target.messageId) return false;
      const outcome = await options.sessions.loadAround(target.roleId, target.messageId);
      if (!current(target)) return false;
      if (outcome === "loaded" && found(target)) return true;
      if (outcome !== "stale" && outcome !== "superseded") return false;
      // One reconciliation budget belongs to the intent, including later removal.
      if (target.retries++ >= 1) return false;
      await options.sessions.sync(target.roleId);
      if (!current(target)) return false;
      await options.sessions.loadAround(target.roleId, target.messageId);
      return current(target) && found(target);
    } finally { target.reading = false; }
  }
  async function reveal(target: Intent) {
    const loaded = await load(target);
    if (!current(target)) return false;
    publish({ roleId: target.roleId, pendingMessageKey: loaded ? target.key : "", highlightedMessageKey: loaded ? target.key : "", error: loaded ? "" : options.sessions.getSnapshot().errors[target.roleId] || "消息已不可用" });
    return loaded;
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    cancel,
    /** Called only after the shell has committed an actual role/route change. */
    observeRole(roleId: string) { if (intent && intent.roleId !== roleId) cancel(); },
    async locate(request: MessageNavigationTarget, authorized: () => boolean = () => true, onCancelLeave?: () => void) {
      clearTimer();
      const target: Intent = { ...request, token: Symbol(), scope: options.sessions.getSnapshot().scope, key: request.messageId || request.messageKey || "", retries: 0, reading: false, accepted: false };
      intent = target;
      const active = () => current(target) && authorized();
      if (!await options.navigate(target.roleId, active, onCancelLeave) || !active()) {
        if (current(target)) cancel();
        return false;
      }
      target.accepted = true;
      if (!target.key) { cancel(); return true; }
      return reveal(target);
    },
    mounted(roleId: string, messageKey: string, element: HTMLElement, scroll: ChatMessageNavigationScroller) {
      const target = intent;
      if (!target || !target.accepted || !current(target) || roleId !== target.roleId || messageKey !== target.key || snapshot.pendingMessageKey !== messageKey || !found(target)) return;
      scroll(element, () => {
        if (!current(target)) return;
        publish({ ...snapshot, pendingMessageKey: "" });
        clearTimer();
        // This timer expires visual feedback only; mounting always comes from
        // the real virtual row ref and never relies on a timeout.
        highlightTimer = setTimeout(() => { if (current(target)) publish({ ...snapshot, highlightedMessageKey: "" }); }, 2400);
      });
    },
    /** Reconcile a pending target after an authoritative session replacement. */
    reconcile() {
      const target = intent;
      if (!target) return;
      if (!current(target)) { cancel(); return; }
      if (!target.accepted || target.reading || !snapshot.pendingMessageKey || found(target)) return;
      if (!target.messageId || target.retries++ >= 1) { publish({ ...snapshot, pendingMessageKey: "", highlightedMessageKey: "", error: "消息已不可用" }); return; }
      void reveal(target);
    },
  };
}
/** The single navigator installed by each application shell. */
export type MessageNavigator = ReturnType<typeof createMessageNavigator>;
