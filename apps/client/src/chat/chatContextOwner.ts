import { errorFeedback } from "@yinfengwindy/shiori-sdk/host-internal";
import { isUncertainClientError, type ClientRequest } from "../api/clientApi";
import type { ClientSessionStore } from "../session/clientSessionStore";
import { ChatContextCache } from "./chatContextCache";
import { contextResultFeedback } from "./chatContextState";

/** Root-scoped user context cache and compaction action, independent of chat rows. */
export function createChatContextOwner(options: { request: ClientRequest; sessions: ClientSessionStore }) {
  const cache = new ChatContextCache(options.request);
  const active = new Map<symbol, { roleId: string; sessionKey: string }>();
  const operations = new Map<string, symbol>();
  let scope = options.sessions.getSnapshot().scope, connected = true, lifetime = 0;
  let stop: (() => void) | undefined;
  const reread = () => { if (connected) for (const item of active.values()) void cache.read(item.roleId, item.sessionKey); };
  function start() {
    if (stop) return;
    const offState = options.sessions.subscribe(() => {
      const next = options.sessions.getSnapshot().scope;
      if (next !== scope) { scope = next; lifetime++; operations.clear(); cache.clear(); reread(); }
    });
    const offEvents = options.sessions.subscribeEvents(notification => {
      if (notification.type === "revoked") { lifetime++; operations.clear(); cache.clear(); connected = false; return; }
      if (notification.type === "disconnected") {
        connected = false; lifetime++; cache.invalidate();
        for (const roleId of operations.keys()) cache.setAction(roleId, `role:${roleId}`, "unknown");
        operations.clear(); return;
      }
      if (notification.type === "resync") { connected = true; cache.invalidate({}, notification.reason === "connection"); reread(); return; }
      const { event } = notification;
      if (event.method === "chat.context.updated") {
        cache.invalidate(event.payload.role_id ? { roleId: event.payload.role_id } : {});
        // A group-context invalidation never copies its busy/result into the
        // current requestable user context. Read its actual state instead.
        reread();
      } else if (event.method === "roles.updated" || event.method === "runtime.applied") {
        cache.invalidate(event.method === "roles.updated" ? { roleId: event.payload.role_id } : {}, true); reread();
      } else if (["chat.done", "chat.error", "chat.cancelled"].includes(event.method)) {
        for (const item of active.values()) void cache.finishTurn(item.roleId, item.sessionKey);
      } else if (event.method === "session.updated" && event.payload.change === "message_appended") {
        cache.invalidate({ roleId: event.payload.role_id }); reread();
      }
    });
    stop = () => { offEvents(); offState(); stop = undefined; lifetime++; operations.clear(); cache.clear(); };
  }
  return {
    cache, start,
    dispose() { stop?.(); active.clear(); },
    activate(roleId: string, sessionKey: string) {
      const lease = Symbol(); active.set(lease, { roleId, sessionKey });
      if (connected) void cache.read(roleId, sessionKey);
      return () => { active.delete(lease); };
    },
    beginModelUpdate(roleId: string) {
      const finish = cache.beginModelUpdate(roleId);
      return () => { finish(); reread(); };
    },
    async compact(roleId: string, sessionKey: string) {
      const snapshot = cache.get(roleId, sessionKey);
      if (!connected || operations.has(roleId) || snapshot.action === "unknown" || !snapshot.status?.can_compact || snapshot.status.busy) {
        cache.setNotice(roleId, sessionKey, snapshot.status?.reason || "上下文当前不可用"); return null;
      }
      const token = Symbol(), life = lifetime, update = cache.beginUpdate(roleId, sessionKey);
      operations.set(roleId, token); cache.setAction(roleId, sessionKey, "running");
      const owned = () => lifetime === life && operations.get(roleId) === token;
      try {
        const result = await options.request("chat.context.compact", { role_id: roleId });
        if (!owned()) return null;
        update.accept(result);
        const feedback = contextResultFeedback(result);
        cache.setNotice(roleId, sessionKey, feedback.message);
        return { ...feedback, success: Boolean(result.result?.committed) };
      } catch (failure) {
        if (!owned()) return null;
        const uncertain = isUncertainClientError(failure);
        const feedback = errorFeedback(failure, "上下文操作未完成，请稍后重试");
        cache.setAction(roleId, sessionKey, uncertain ? "unknown" : "idle");
        cache.setNotice(roleId, sessionKey, uncertain ? "操作结果待确认，重新连接后读取状态" : feedback.message);
        return { ...feedback, success: false };
      } finally {
        if (owned()) {
          operations.delete(roleId);
          if (cache.get(roleId, sessionKey).action === "running") cache.setAction(roleId, sessionKey, "idle");
          // A model/tool event can supersede the compact response with an early
          // busy read. Reconcile once after the accepted operation finishes.
          if (connected && (!update.current() || cache.get(roleId, sessionKey).status?.busy)) {
            const notice = cache.get(roleId, sessionKey).notice;
            cache.invalidate({ roleId, sessionKey });
            await cache.finishTurn(roleId, sessionKey);
            if (life === lifetime && !operations.has(roleId)) cache.setNotice(roleId, sessionKey, notice);
          }
        }
      }
    },
  };
}
/** The actual root owner installed in application services. */
export type ChatContextOwner = ReturnType<typeof createChatContextOwner>;
