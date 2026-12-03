import { errorMessage } from "@yinfengwindy/shiori-sdk";
import { isUncertainClientError } from "../api/clientApi";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientHost } from "../platform/ClientHost";
import type { ClientChatImageEntry } from "./chatImageHistory";
import { buildChatImageHistoryKey, resolveChatImageSelectionKey } from "./chatImageHistory";
import { registerResponseMedia } from "../session/protocolAdapter";

type Action = "idle" | "saving" | "saved" | "download-requested" | "cancelled" | "added" | "refresh-failed" | "unknown" | "failed";
type MediaAction = { token: symbol; kind: "save" | "add"; pending: boolean; persisted: boolean; action: Action; notice: string };
/** Complete media-only history and selection; session messages remain in their sole owner. */
export function createChatMediaOwner(services: ClientApplicationServices, host: Pick<ClientHost, "saveResource">) {
  let scope = services.sessions.getSnapshot().scope, roleId = "", lifetime = 0, readTicket = 0;
  let revision = "", pending: Promise<void> | undefined, dirty = false;
  let snapshot = { scope, roleId: "", entries: [] as ClientChatImageEntry[], selectedKey: "", latestKey: "", loading: false, error: "", action: "idle" as Action, notice: "" };
  const listeners = new Set<() => void>();
  // Action tokens survive view changes, but never authorization changes. They
  // contain no image data and never replay accepted work.
  const uncertainCopies = new Set<string>();
  const actions = new Map<string, MediaAction>();
  let selectionIntent: string | null = null;
  const copyKey = (id: string, resourceId: string) => JSON.stringify([scope, id, resourceId]);
  let off: (() => void) | undefined;
  function publish(next: typeof snapshot) {
    const entry = next.entries.find(item => item.historyKey === next.selectedKey);
    const key = entry ? copyKey(next.roleId, entry.resourceId) : "";
    const action = actions.get(key);
    const unresolved = uncertainCopies.has(key);
    snapshot = { ...next, action: action?.pending ? "saving" : unresolved ? "unknown" : action?.action ?? "idle",
      notice: unresolved ? "添加结果待确认，请检查素材库；不会自动重发" : action?.notice ?? "" };
    for (const listener of listeners) listener();
  }
  const version = () => { const current = services.sessions.readSnapshot(roleId); return current ? `${current.epoch}:${current.revision}` : ""; };
  function invalidate() { dirty = true; void read(); }
  async function read(retry = true) {
    if (!roleId) return;
    if (pending) { dirty = true; return pending; }
    const life = lifetime, ticket = ++readTicket, id = roleId, resourceGeneration = services.resources.generation;
    dirty = false;
    revision = version();
    publish({ ...snapshot, loading: true, error: "" });
    const work = (async () => {
      try {
        const result = await services.request("session.imageHistory", { role_id: id });
        if (life !== lifetime || ticket !== readTicket || resourceGeneration !== services.resources.generation) return;
        if (result.role_id !== id || result.session_key !== `role:${id}`) throw new Error("图片历史与请求角色不一致");
        const actual = version();
        const currentSnapshot = services.sessions.readSnapshot(roleId);
        if (currentSnapshot && (currentSnapshot.epoch !== result.epoch || currentSnapshot.revision > result.revision)) {
          dirty = retry;
          if (!retry) publish({ ...snapshot, error: "图片历史已更新，请重试" });
          return;
        }
        registerResponseMedia(result, services.resources.register);
        const entries = result.media_items.flatMap(message => message.media_items.filter(item => item.kind === "image").map(item => ({
          historyKey: buildChatImageHistoryKey(message.message_id, item.index), resourceId: item.id,
          messageId: message.message_id, mediaIndex: item.index, timestamp: message.timestamp,
        })));
        const latestKey = entries.at(-1)?.historyKey ?? "";
        const hasNewImage = snapshot.latestKey && latestKey !== snapshot.latestKey && !snapshot.entries.some(entry => entry.historyKey === latestKey);
        // Replace the complete authority. An old slot or deleted row must never
        // survive by unioning a previous index into the new result.
        const selectedKey = selectionIntent !== null ? resolveChatImageSelectionKey(entries, selectionIntent)
          : hasNewImage ? latestKey : resolveChatImageSelectionKey(entries, snapshot.selectedKey);
        selectionIntent = null;
        publish({ ...snapshot, entries, selectedKey, latestKey });
        revision = actual;
      } catch (failure) { if (life === lifetime) publish({ ...snapshot, error: errorMessage(failure) }); }
      finally {
        if (life === lifetime && ticket === readTicket) publish({ ...snapshot, loading: false });
      }
    })();
    pending = work;
    await work;
    if (pending !== work) return;
    pending = undefined;
    // A newer durable snapshot can invalidate the in-flight index. One followup
    // reads that version; token and mood updates do not call this owner.
    if (life === lifetime && dirty) { dirty = false; queueMicrotask(() => { if (life === lifetime) void read(false); }); }
  }
  function activate(id: string) {
    const nextScope = services.sessions.getSnapshot().scope;
    if (id === roleId && scope === nextScope) return;
    if (scope !== nextScope) { uncertainCopies.clear(); actions.clear(); }
    roleId = id; scope = nextScope; lifetime++; readTicket++; pending = undefined; revision = ""; dirty = false;
    selectionIntent = null;
    publish({ scope, roleId, entries: [], selectedKey: "", latestKey: "", loading: false, error: "", action: "idle", notice: "" });
    void read();
  }
  function selected() { return snapshot.entries.find(entry => entry.historyKey === snapshot.selectedKey) ?? null; }
  async function action(kind: "save" | "add") {
    const entry = selected();
    if (!entry || !roleId) return;
    const id = roleId, life = lifetime, resourceGeneration = services.resources.generation;
    const actionScope = scope, key = copyKey(id, entry.resourceId);
    if (actions.get(key)?.pending || kind === "add" && uncertainCopies.has(key)) return;
    const operation: MediaAction = { token: Symbol(), kind, pending: true, persisted: false, action: "saving", notice: "" };
    actions.set(key, operation);
    const owned = () => scope === actionScope && actions.get(key)?.token === operation.token && resourceGeneration === services.resources.generation;
    const currentView = () => lifetime === life && roleId === id;
    function settle(result: Action, notice: string) {
      if (!owned()) return;
      operation.pending = false; operation.action = result; operation.notice = notice;
      publish(snapshot);
    }
    publish(snapshot);
    try {
      if (kind === "save") {
        const result = await host.saveResource(entry.resourceId);
        settle(result.status, result.status === "saved" ? "图片已保存" : result.status === "download-requested" ? "已请求下载图片" : "");
      } else {
        const result = await services.request("roles.assets.add", { role_id: id, source: { kind: "message_image", resource_id: entry.resourceId } });
        if (!owned()) return;
        operation.persisted = true;
        uncertainCopies.delete(key);
        if (currentView()) {
          registerResponseMedia(result, services.resources.register);
          services.sessions.setRoles(roles => roles.map(role => role.id === id ? result.role : role));
        }
        // A view switch cannot apply an older role snapshot. Re-read current
        // roles after persistence, and retain any refresh failure separately.
        const refreshed = await services.sessions.refreshRoles();
        settle(refreshed ? "added" : "refresh-failed", refreshed ? "已加入素材库" : "已加入素材库，角色列表刷新失败");
      }
    } catch (failure) {
      if (!owned()) return;
      if (kind === "add" && !operation.persisted && isUncertainClientError(failure)) uncertainCopies.add(key);
      settle(operation.persisted ? "refresh-failed" : isUncertainClientError(failure) ? "unknown" : "failed",
        operation.persisted ? `已加入素材库，刷新失败：${errorMessage(failure)}` : isUncertainClientError(failure)
          ? kind === "add" ? "添加结果待确认，请检查素材库；不会自动重发" : "保存结果待确认，请检查下载记录"
          : errorMessage(failure));
    }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start() {
      if (off) return;
      const stopState = services.sessions.subscribe(() => {
        if (scope !== services.sessions.getSnapshot().scope) { activate(roleId); return; }
        const next = version(); if (next && next !== revision) invalidate();
      });
      const stopEvents = services.subscribeEvents(notification => {
        if (notification.type === "revoked") { activate(""); return; }
        if (notification.type === "disconnected") {
          for (const [key, action] of actions) {
            if (!action.pending) continue;
            if (action.kind === "add" && !action.persisted) uncertainCopies.add(key);
            action.pending = false;
            action.action = action.persisted ? "refresh-failed" : "unknown";
            action.notice = action.persisted ? "已加入素材库，角色列表刷新失败" : action.kind === "add" ? "添加结果待确认，请检查素材库；不会自动重发" : "保存结果待确认，请检查下载记录";
          }
          lifetime++; readTicket++; pending = undefined; revision = "";
          publish({ ...snapshot, loading: false }); return;
        }
        if (notification.type === "resync") invalidate();
      });
      off = () => { stopState(); stopEvents(); off = undefined; };
    },
    activate, refresh: invalidate,
    dispose() { off?.(); lifetime++; readTicket++; pending = undefined; roleId = ""; revision = ""; selectionIntent = null; actions.clear(); uncertainCopies.clear(); },
    select,
    step(offset: number) { const index = snapshot.entries.findIndex(entry => entry.historyKey === snapshot.selectedKey); const entry = snapshot.entries[index + offset]; if (entry) select(entry.historyKey); },
    save: () => action("save"), add: () => action("add"),
  };
  function select(key: string) {
    if (!roleId || !key) return;
    selectionIntent = snapshot.loading || snapshot.error || !snapshot.entries.some(entry => entry.historyKey === key) ? key : null;
    publish({ ...snapshot, selectedKey: key });
  }
}
