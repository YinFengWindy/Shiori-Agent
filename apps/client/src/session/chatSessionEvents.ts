import type { ChatSession } from "../shared/types";
import type { SessionMessage } from "@yinfengwindy/shiori-sdk";
import type { ChatEvent, ChatState, SessionSnapshot } from "./types";
import { isClientEventMethod } from "../api/clientDecoder";
import { isRecord } from "../shared/isRecord";
import { applyChatStreamDelta, applyChatToolStarted, applyChatToolCompleted, failChatStream, finishChatStream, finalizeChatCancellation } from "../chat/chatStreamingState";
import type { createChatOperations } from "./chatOperations";
import type { createChatSessionReads } from "./chatSessionReads";
import { ensureChatMessageRenderId } from "../chat/chatMessageIdentity";

/** Reconcile persisted events through snapshots; stream only the current backend turn. */
export function createChatSessionEvents<S extends ChatSession>(
  state: ChatState<S>, reads: ReturnType<typeof createChatSessionReads<S>>,
  operations: ReturnType<typeof createChatOperations<S>>,
) {
  let connectionId = "", epoch = "", watermark = 0, lifetime = 0, repairingGap = false;
  let gapTimer: ReturnType<typeof setTimeout> | undefined;
  const gapRoles = new Set<string>();
  const buffered = new Map<string, ChatEvent[]>();
  const failures = new Map<string, { userId: string; clientId: string; turnId: string; rows: SessionMessage[] }>();
  function repairGap() {
    if (repairingGap || gapTimer !== undefined) return;
    const life = lifetime;
    repairingGap = true;
    void (async () => {
      // One bounded batch, with a queued follow-up if a later gap affects a role
      // whose snapshot has already been read. Never fan out beyond one request.
      const batch = [...gapRoles];
      for (const id of batch) {
        if (life !== lifetime) return;
        gapRoles.delete(id);
        if (state.read(id)) await reads.sync(id);
      }
    })().finally(() => {
      if (life !== lifetime) return;
      repairingGap = false;
      if (gapRoles.size) gapTimer = setTimeout(() => { gapTimer = undefined; repairGap(); }, 100);
    });
  }
  function receive(event: ChatEvent): boolean {
    if (!isClientEventMethod(event.method)) return false;
    if (!connectionId || event.connection_id !== connectionId || event.epoch !== epoch || event.watermark === undefined) return false;
    if (event.watermark <= watermark) return false;
    const gap = event.watermark !== watermark + 1;
    watermark = event.watermark;
    if (gap) {
      for (const id of state.roleIds()) gapRoles.add(id);
      repairGap();
    }
    if (event.method === "roles.updated") return true;
    const p = event.payload;
    const key = typeof p.session_key === "string" ? p.session_key : isRecord(p.session) ? String(p.session.key ?? "") : "";
    if (!key.startsWith("role:")) return true;
    const roleId = key.slice(5), current = state.read(roleId);
    if (!current) return true;
    const turnId = String(p.turn_id ?? "");
    if (["session.updated", "chat.message", "chat.done", "chat.error", "chat.cancelled"].includes(event.method)) {
      if (["chat.done", "chat.error", "chat.cancelled"].includes(event.method) && operations.active(roleId)?.turnId === turnId) {
        const cancelling = operations.active(roleId)?.cancelling;
        if (event.method === "chat.done") failures.delete(roleId);
        operations.turn(roleId, null);
        const ended = event.method === "chat.done" ? finishChatStream(current, {
          total_tokens: typeof p.total_tokens === "number" ? p.total_tokens : undefined,
          thinking_duration_ms: typeof p.thinking_duration_ms === "number" ? p.thinking_duration_ms : undefined,
        }, turnId) : event.method === "chat.cancelled" ? finalizeChatCancellation(current, "interrupted", turnId) : failChatStream(current, turnId);
        state.write(roleId, { ...current, messages: ended.messages });
        if (event.method === "chat.error" && !cancelling) {
          const user = [...current.messages].reverse().find(message => message.role === "user");
          if (user) failures.set(roleId, { userId: user.id ?? "", clientId: String(user.metadata?.client_message_id ?? ""), turnId,
            rows: [...ended.messages.filter(message => message.role === "assistant" && !message.id && message.seq == null && message.metadata?.turn_id === turnId),
              ensureChatMessageRenderId({ role: "error", content: String(p.message ?? "对话失败"), timestamp: new Date().toISOString(),
                metadata: { turn_id: turnId, error_detail: String(p.detail ?? "") } })] });
          restoreFailure(roleId);
        }
      }
      void reads.sync(roleId);
      return true;
    }
    if (operations.active(roleId)?.turnId !== turnId) {
      // Another client may own this turn; establish authoritative ownership first.
      const events = buffered.get(roleId) ?? [];
      // Bounded connection-local state; persisted terminal snapshots remain authoritative.
      if (events.length < 512) events.push(event);
      buffered.set(roleId, events);
      if (!reads.syncing(roleId)) void reads.sync(roleId);
      return true;
    }
    applyStream(roleId, event);
    return true;
  }
  function applyStream(roleId: string, event: ChatEvent) {
    const current = state.read(roleId), p = event.payload, turnId = String(p.turn_id ?? "");
    if (!current || operations.active(roleId)?.turnId !== turnId) return;
    if (event.method === "chat.delta") {
      state.write(roleId, { ...current, messages: applyChatStreamDelta(current, String(p.content_delta ?? ""), String(p.thinking_delta ?? ""), turnId).messages });
    } else if (event.method === "chat.tool.started" || event.method === "chat.tool.completed") {
      const tool = { turnId, iteration: Number(p.iteration ?? 1), callId: String(p.call_id ?? ""), toolName: String(p.tool_name ?? ""), arguments: isRecord(p.arguments) ? p.arguments : {} };
      const next = event.method === "chat.tool.started" ? applyChatToolStarted(current, tool)
        : applyChatToolCompleted(current, { ...tool, finalArguments: isRecord(p.final_arguments) ? p.final_arguments : {}, status: String(p.status ?? "error"), resultPreview: String(p.result_preview ?? "") });
      state.write(roleId, { ...current, messages: next.messages });
    }
  }
  function restoreFailure(roleId: string) {
    const failure = failures.get(roleId), session = state.read(roleId);
    if (!failure || !session) return;
    const user = [...session.messages].reverse().find(message => message.role === "user");
    if (!user || !(failure.userId && user.id === failure.userId
      || failure.clientId && user.metadata?.client_message_id === failure.clientId)) { failures.delete(roleId); return; }
    // Retry keeps the same persisted user. A newer persisted assistant result
    // retires the old failure even when its terminal event was missed.
    if (session.messages.slice(session.messages.lastIndexOf(user) + 1).some(message => message.role === "assistant" && message.id
      && message.metadata?.turn_id && message.metadata.turn_id !== failure.turnId && !message.metadata.interrupted_reply)) {
      failures.delete(roleId); return;
    }
    if (operations.active(roleId)) return;
    const rows = failure.rows.filter(row => !session.messages.some(message => message.role === row.role && message.metadata?.turn_id === failure.turnId));
    if (rows.length) state.write(roleId, { ...session, messages: [...session.messages, ...rows] });
  }
  return { receive,
    connection: () => connectionId ? { connectionId, epoch } : undefined,
    observeConnection(connection: { connectionId: string; epoch: string }) {
      connectionId = connection.connectionId; epoch = connection.epoch; watermark = 0;
    },
    observeSnapshot(snapshot: SessionSnapshot<S>) {
      if (!snapshot.connectionId) return false;
      if (connectionId && (snapshot.connectionId !== connectionId || snapshot.epoch !== epoch)) return false;
      connectionId = snapshot.connectionId; epoch = snapshot.epoch;
      watermark = Math.max(watermark, snapshot.watermark ?? 0);
      return true;
    },
    flush: (roleId: string) => { const pending = buffered.get(roleId) ?? []; buffered.delete(roleId); for (const event of pending) applyStream(roleId, event); restoreFailure(roleId); },
    reset: () => {
      lifetime++; connectionId = ""; epoch = ""; watermark = 0; repairingGap = false; buffered.clear(); failures.clear(); gapRoles.clear();
      if (gapTimer !== undefined) clearTimeout(gapTimer);
      gapTimer = undefined;
    } };
}
