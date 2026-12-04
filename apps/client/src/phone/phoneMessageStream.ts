import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientPhoneMessage } from "../api/responses.generated";
import { registerResponseMedia, registerPhoneMessageMedia } from "../session/protocolAdapter";

/** Each source keeps its own sequence cursor and authorization/read lifetime. */
export function createPhoneMessageStream(
  services: ClientApplicationServices, roleId: string, threadId: string,
  source: "conversation" | "listening", enabled: boolean,
) {
  let state = {
    messages: (enabled ? null : []) as ClientPhoneMessage[] | null,
    hasMore: false, before: null as number | null, loading: false, error: "",
  };
  let generation = 0, older = false, connected = true;
  let scope = services.sessions.getSnapshot().scope;
  let early: ClientPhoneMessage[] = [];
  const listeners = new Set<() => void>();
  const publish = (next: typeof state) => { state = next; listeners.forEach(listener => listener()); };
  const merge = (left: readonly ClientPhoneMessage[], right: readonly ClientPhoneMessage[]) => {
    const rows = new Map(left.map(row => [row.id, row]));
    for (const row of right) rows.set(row.id, row);
    return [...rows.values()];
  };

  async function load(before: number | null) {
    if (!enabled || !connected || older && before !== null) return;
    const ticket = before === null ? ++generation : generation;
    if (before === null) {
      early = []; older = false;
      publish({ ...state, messages: null, error: "", loading: true });
    } else {
      older = true;
      publish({ ...state, error: "", loading: true });
    }
    try {
      const payload = { role_id: roleId, thread_id: threadId, ...(before === null ? {} : { before_seq: before }) };
      const result = source === "conversation"
        ? await services.request("phone.conversation.messages", payload)
        : await services.request("phone.listening.messages", payload);
      if (ticket !== generation) return;
      if (result.thread_id !== threadId) throw new Error("会话结果不匹配");
      if (result.messages.some(row => row.listened !== (source === "listening"))) throw new Error("消息来源不匹配");
      registerResponseMedia(result, services.resources.register);
      const messages = before === null ? merge(result.messages, early) : merge(result.messages, state.messages ?? []);
      early = [];
      publish({ messages, hasMore: result.has_more, before: result.next_before_seq, loading: false, error: "" });
    } catch (error) {
      if (ticket === generation) publish({ ...state, error: errorMessage(error) });
    } finally {
      if (ticket === generation) { older = false; publish({ ...state, loading: false }); }
    }
  }

  function invalidate() {
    generation++; early = []; older = false;
    publish({ messages: enabled ? null : [], hasMore: false, before: null, error: enabled ? "服务未连接" : "", loading: false });
  }
  const off = services.subscribeEvents(notification => {
    if (notification.type === "revoked" || notification.type === "disconnected") {
      connected = false; invalidate(); return;
    }
    if (notification.type === "resync") { connected = true; void load(null); return; }
    const event = notification.event;
    if (event.method === "identities.updated" || event.method === "accounts.updated") {
      void load(null); return;
    }
    let rows: ClientPhoneMessage[] = [];
    if (source === "conversation" && event.method === "phone.conversation.updated"
      && event.payload.role_id === roleId && event.payload.thread_id === threadId) rows = event.payload.messages;
    if (source === "listening" && event.method === "phone.listening.heard"
      && event.payload.role_id === roleId && event.payload.thread_id === threadId) rows = [event.payload.message];
    if (!enabled || !connected || !rows.length) return;
    if (rows.some(row => row.listened !== (source === "listening"))) return;
    rows.forEach(row => registerPhoneMessageMedia(row, services.resources.register));
    if (state.messages) publish({ ...state, messages: merge(state.messages, rows) });
    else early = merge(early, rows);
  });
  const offScope = services.sessions.subscribe(() => {
    const next = services.sessions.getSnapshot().scope;
    if (next === scope) return;
    scope = next; connected = false; invalidate();
  });
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh: () => load(null),
    loadOlder: () => !state.error && state.hasMore && state.before !== null ? load(state.before) : Promise.resolve(),
    dispose() { off(); offScope(); connected = false; generation++; early = []; },
  };
}
