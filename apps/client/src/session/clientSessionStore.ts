import { createNotificationReads } from "./notificationReads";
import { BridgeError, type SessionMessage, type SessionPayload } from "@yinfengwindy/shiori-sdk";
import { ClientApiError, type ClientRequest } from "../api/clientApi";
import { createClientEvents } from "../api/clientEvents";
import type { ClientEvent } from "../api/clientDecoder";
import type { ClientResource, ClientRole } from "../api/responses.generated";
import type { ChatSendRequest } from "../shared/types";
import type { PendingOperation } from "./types";
import { createClientSessionState, type ClientTurn } from "./clientSessionState";
import { createChatSession } from "./createChatSession";
import { createChatTransport, registerResponseMedia } from "./protocolAdapter";
import { settleOperationDraft } from "./settleOperationDraft";
import { createChatRetry } from "./chatRetry";

/** Host adapters provide transport/identity and effects, never another copy of chat state. */
export type ClientSessionStoreOptions = {
  request: ClientRequest;
  scope(): string | Promise<string>;
  storage: Storage;
  onError?(message: string, roleId: string, failure?: { code?: string; details?: Record<string, unknown> }): void;
  onAccepted?(operation: PendingOperation): void;
  onMedia?(item: ClientResource): void;
};

// Session projections carry created_at; read notifications carry the server generation.
type UnreadLifetime = { createdAt?: string; generation?: string };

/** Owns shared role/session/turn/error state for one authenticated client connection. */
export function createClientSessionStore(options: ClientSessionStoreOptions) {
  const state = createClientSessionState();
  let visibleRole = "", visible = true, generation = 0, rolesGeneration = 0;
  let identifying: Promise<boolean> | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  const errorOwners = new Map<string, { source: "read" | "action" | null }>();
  function publishError(message: string, roleId: string, failure: unknown, source: "read" | "action") {
    // A fresh owner also records repeated text and explicit clearing, so an old
    // read cannot settle a later failure merely because their messages match.
    errorOwners.set(roleId, { source: message ? source : null });
    const snapshot = state.getSnapshot();
    if ((snapshot.errors[roleId] ?? "") !== message) {
      const errors = { ...snapshot.errors };
      if (message) errors[roleId] = message; else delete errors[roleId];
      state.update({ ...snapshot, errors });
    }
    if (message) options.onError?.(message, roleId, failure instanceof BridgeError ? failure : undefined);
  }
  function report(message: string, roleId = visibleRole, failure?: unknown) { publishError(message, roleId, failure, "action"); }
  const receipts = createNotificationReads(options.storage, options.request, report);
  // Keep the high-water mark even when no rows remain: the final turn projects earlier chat.message rows again.
  const unread = new Map<string, UnreadLifetime & { through: number; rows: Map<string, number> }>();
  function showCount(roleId: string, count: number) {
    const snapshot = state.getSnapshot();
    if ((snapshot.unreadCounts[roleId] ?? 0) !== count) {
      state.update({ ...snapshot, unreadCounts: { ...snapshot.unreadCounts, [roleId]: count } });
    }
  }
  function unreadFor(roleId: string, lifetime: UnreadLifetime) {
    const previous = unread.get(roleId);
    const rebuilt = previous?.createdAt !== undefined && lifetime.createdAt !== undefined && previous.createdAt !== lifetime.createdAt;
    const regenerated = previous?.generation && lifetime.generation && previous.generation !== lifetime.generation;
    if (previous && !rebuilt && !regenerated) {
      previous.createdAt ??= lifetime.createdAt;
      previous.generation ??= lifetime.generation;
      return previous;
    }
    const next = { ...lifetime, through: -1, rows: new Map<string, number>() };
    unread.set(roleId, next);
    if (previous) { receipts.forget(roleId); showCount(roleId, 0); }
    return next;
  }
  function markThrough(roleId: string, seq: number, lifetime: UnreadLifetime) {
    const progress = unreadFor(roleId, lifetime);
    if (seq <= progress.through) return;
    progress.through = seq;
    const { rows } = progress;
    if (!rows.size) return;
    for (const [id, position] of rows) if (position <= seq) rows.delete(id);
    showCount(roleId, rows.size);
  }
  function reportRead(roleId: string, sessionKey: string, message: SessionMessage) {
    const session = state.getSnapshot().sessions[roleId];
    if (!session || session.key !== sessionKey || !session.messages.includes(message)
      || !message.id || !message.timestamp || message.seq === undefined || message.role !== "assistant" || message.streaming) return;
    // A new session's first append can arrive before its snapshot replaces the old UI.
    const createdAt = unread.get(roleId)?.createdAt;
    if (createdAt !== undefined && createdAt !== session.created_at) return;
    receipts.observe(roleId, sessionKey, message);
    markThrough(roleId, message.seq, { createdAt: session.created_at });
  }
  function beginRead(roleId: string) {
    const previous = errorOwners.get(roleId);
    return {
      failed(error: unknown) {
        if (errorOwners.get(roleId) === previous && previous?.source !== "action") {
          publishError(error instanceof Error ? error.message : String(error), roleId, error, "read");
        }
      },
      recovered() {
        if (previous?.source === "read" && errorOwners.get(roleId) === previous) report("", roleId);
      },
    };
  }
  function updateSession(roleId: string, update: (current: SessionPayload | null) => SessionPayload | null) {
    const snapshot = state.getSnapshot(), current = snapshot.sessions[roleId] ?? null, next = update(current);
    if (next === current) return;
    // A first append may have already established the replacement session's badge.
    const projected = unread.get(roleId)?.createdAt ?? current?.created_at;
    const changed = current?.created_at !== next?.created_at;
    const replaced = changed && projected !== undefined && projected !== next?.created_at;
    if (changed && current) receipts.forget(roleId);
    if (replaced) unread.delete(roleId);
    const sessions = { ...snapshot.sessions };
    if (next) sessions[roleId] = next; else delete sessions[roleId];
    state.update({ ...snapshot, sessions, ...(replaced ? { unreadCounts: { ...snapshot.unreadCounts, [roleId]: 0 } } : {}) });
  }
  function turn(roleId: string, value: ClientTurn | null) {
    const snapshot = state.getSnapshot(), previous = snapshot.turns[roleId];
    if (previous?.turnId === value?.turnId && previous?.cancelling === value?.cancelling) return;
    const turns = { ...snapshot.turns };
    if (value) turns[roleId] = value; else delete turns[roleId];
    state.update({ ...snapshot, turns });
  }
  const request: ClientRequest = async (method, payload) => {
    const life = generation, result = await options.request(method, payload);
    if (life === generation && options.onMedia) registerResponseMedia(result, options.onMedia);
    return result;
  };
  const transport = createChatTransport({ request, scope: () => {
    const scope = state.getSnapshot().scope;
    if (!scope) throw new ClientApiError("客户端身份尚未确认", "unauthorized", "rejected");
    return scope;
  } });
  const events = createClientEvents({ receive: consumeEvent, repairGap: () => owner.repairGap() });
  const owner = createChatSession(transport, {
    read: roleId => state.getSnapshot().sessions[roleId] ?? null,
    write: (roleId, session) => updateSession(roleId, () => session),
    activeRole: () => visibleRole,
    roleIds: () => Object.keys(state.getSnapshot().sessions),
    activeTurn: roleId => state.getSnapshot().turns[roleId],
    turn, report, beginRead,
    invalidateSessions: () => state.update({ ...state.getSnapshot(), sessions: {}, turns: {} }),
    accepted: operation => {
      if (options.onAccepted) options.onAccepted(operation);
      else settleOperationDraft(`${JSON.stringify(state.getSnapshot().scope)}:role:${operation.roleId}`, operation);
    },
  }, options.storage, events.observeSnapshot);
  function retainRoles(roleIds: readonly string[]) {
    const snapshot = state.getSnapshot(), ids = new Set(roleIds);
    const removed = Object.keys(snapshot.sessions).filter(id => !ids.has(id));
    const prune = <T,>(values: Record<string, T>): Record<string, T> => {
      const entries = Object.entries(values).filter(([id]) => ids.has(id));
      return entries.length === Object.keys(values).length ? values : Object.fromEntries(entries);
    };
    for (const id of removed) { owner.invalidate(id); receipts.forget(id); }
    for (const id of unread.keys()) if (!ids.has(id)) unread.delete(id);
    for (const id of errorOwners.keys()) if (!ids.has(id)) errorOwners.delete(id);
    const sessions = prune(snapshot.sessions), turns = prune(snapshot.turns), errors = prune(snapshot.errors), unreadCounts = prune(snapshot.unreadCounts);
    if (sessions !== snapshot.sessions || turns !== snapshot.turns || errors !== snapshot.errors || unreadCounts !== snapshot.unreadCounts) {
      state.update({ ...snapshot, sessions, turns, errors, unreadCounts });
    }
  }
  function setRoles(update: ClientRole[] | ((roles: ClientRole[]) => ClientRole[])) {
    const snapshot = state.getSnapshot(), roles = typeof update === "function" ? update(snapshot.roles) : update;
    const ids = new Set(roles.map(role => role.id));
    for (const role of snapshot.roles) if (!ids.has(role.id)) owner.invalidate(role.id);
    if (roles !== snapshot.roles) { rolesGeneration++; state.update({ ...snapshot, roles }); }
    retainRoles(roles.map(role => role.id));
  }
  function applyScope(scope: string) {
    if (scope === state.getSnapshot().scope) { receipts.connect(scope); return; }
    unread.clear();
    const previousScope = state.getSnapshot().scope;
    generation++; rolesGeneration++; owner.reset();
    // Ready can precede the identity query. Preserve that trusted connection,
    // while clearing domain secrets when an established authority really changes.
    if (previousScope) {
      const connection = events.connection();
      events.revoke();
      if (connection) events.observeConnection(connection);
    }
    errorOwners.clear(); state.reset(scope);
    receipts.connect(scope);
  }
  function identify(): Promise<boolean> {
    if (identifying) return identifying;
    const life = generation;
    const work = Promise.resolve().then(options.scope).then(scope => {
      if (life !== generation) return false;
      if (!scope) throw new ClientApiError("客户端身份尚未确认", "unauthorized", "rejected");
      applyScope(scope);
      return true;
    }).finally(() => { if (identifying === work) identifying = undefined; });
    identifying = work;
    return work;
  }
  async function ensureScope(roleId = visibleRole) {
    const life = generation;
    try { return await identify() ? generation : null; }
    catch (error) { if (life === generation) report(error instanceof Error ? error.message : String(error), roleId, error); return null; }
  }
  async function refreshRoles(): Promise<ClientRole[] | null> {
    const life = await ensureScope(""), ticket = ++rolesGeneration;
    if (life === null) return null;
    try {
      const result = await request("roles.list", {});
      if (life !== generation || ticket !== rolesGeneration) return null;
      setRoles(result.roles);
      return result.roles;
    } catch (error) { if (life === generation) report(error instanceof Error ? error.message : String(error), "", error); return null; }
  }
  async function sync(roleId: string) { if (await ensureScope(roleId) === null) return null; return owner.sync(roleId); }
  async function send(roleId: string, request: ChatSendRequest) { if (await ensureScope(roleId) === null) return false; report("", roleId); return owner.send(roleId, request); }
  const retryTurn = createChatRetry({ request, owner, read: id => state.getSnapshot().sessions[id] ?? null,
    updateSession, report, generation: () => generation });
  async function retry(roleId: string, errorKey: string) { if (await ensureScope(roleId) === null) return false; report("", roleId); return retryTurn(roleId, errorKey); }
  async function cancel(roleId: string) { if (await ensureScope(roleId) === null) return false; return owner.cancel(roleId); }
  async function loadOlder(roleId: string) { if (await ensureScope(roleId) === null) return false; return owner.loadOlder(roleId); }
  async function loadAround(roleId: string, messageId: string) {
    if (await ensureScope(roleId) === null) return "superseded" as const;
    return owner.loadAround(roleId, messageId);
  }
  function observeRole(roleId: string, isVisible = true) {
    visibleRole = roleId; visible = isVisible;
    if (isVisible) showCount(roleId, unread.get(roleId)?.rows.size ?? 0);
  }
  function consumeEvent(event: ClientEvent) {
    // Only main-chat events enter turn reconciliation. Domain events are
    // delivered once by the admitted bus below, without inventing chat work.
    if (event.method === "session.updated" || (event.method.startsWith("chat.") && event.method !== "chat.context.updated")) owner.receive(event);
    if (event.method === "runtime.applied" || event.method === "roles.updated" || event.method === "session.updated" || event.method === "chat.message") {
      if (refreshTimer === undefined) refreshTimer = setTimeout(() => { refreshTimer = undefined; void refreshRoles().catch(error => report(String(error))); }, 200);
    }
    if (event.method === "notifications.changed") {
      const { role_id, session_key, generation, read_through_seq } = event.payload;
      if (session_key === `role:${role_id}`) markThrough(role_id, read_through_seq, { generation });
    }
    if ((event.method === "session.updated" || event.method === "chat.message") && event.payload.change === "message_appended") {
      const id = event.payload.role_id;
      if (event.payload.session_key !== `role:${id}` || event.payload.session.key !== event.payload.session_key) return;
      const progress = unreadFor(id, { createdAt: event.payload.session.created_at });
      for (const row of event.payload.messages) {
        if (row.role !== "assistant") continue;
        if (row.id && row.seq !== undefined && row.timestamp) {
          if (row.seq <= progress.through) continue;
          progress.rows.set(row.id, row.seq);
          showCount(id, progress.rows.size);
        } else if (row.metadata?.proactive && (!visible || id !== visibleRole)) {
          // A legacy event with no persisted position cannot produce a cross-device receipt.
          showCount(id, (state.getSnapshot().unreadCounts[id] ?? 0) + 1);
        }
      }
    }
  }
  function receive(value: unknown) {
    try { return events.receive(value); }
    catch (error) { report(error instanceof Error ? error.message : String(error), "", error); return false; }
  }
  function disconnect() {
    generation++; rolesGeneration++; identifying = undefined; owner.reset(); events.disconnect(); receipts.disconnect();
    if (refreshTimer !== undefined) { clearTimeout(refreshTimer); refreshTimer = undefined; }
    const snapshot = state.getSnapshot();
    if (Object.keys(snapshot.turns).length) state.update({ ...snapshot, turns: {} });
  }
  return {
    getSnapshot: state.getSnapshot, subscribe: state.subscribe, subscribeEvents: events.subscribe, identify,
    resetConnection(next: { connectionId: string; epoch: string }) {
      const previous = events.connection();
      if (previous?.connectionId === next.connectionId && previous.epoch === next.epoch) { return; }
      disconnect(); events.observeConnection(next);
    },
    disconnect,
    revoke() { const scope = state.getSnapshot().scope; disconnect(); receipts.revoke(); unread.clear(); owner.revoke(scope); errorOwners.clear(); state.reset(""); events.revoke(); },
    observeRole, reportRead, refreshRoles, sync, loadOlder, loadAround, readSnapshot: owner.readSnapshot, send, cancel, retry,
    receive, report, updateSession, setRoles, retainRoles,
    removeRole(roleId: string) { owner.invalidate(roleId); setRoles(roles => roles.filter(role => role.id !== roleId)); },
    readSession: (roleId: string) => state.getSnapshot().sessions[roleId] ?? null,
  };
}

/** The shared controller returned to platform adapters. */
export type ClientSessionStore = ReturnType<typeof createClientSessionStore>;
