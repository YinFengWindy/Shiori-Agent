import { errorMessage } from "@yinfengwindy/shiori-sdk";
import { isUncertainClientError } from "../api/clientApi";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientHost } from "../platform/ClientHost";
import type { ClientChatImageEntry } from "./chatImageHistory";
import { buildChatImageHistoryKey, resolveChatImageSelectionKey } from "./chatImageHistory";
import { registerResponseMedia } from "../session/protocolAdapter";

type Action = "idle" | "saving" | "saved" | "download-requested" | "cancelled" | "added" | "refresh-failed" | "unknown" | "failed";
/** Complete media-only history and selection; session messages remain in their sole owner. */
export function createChatMediaOwner(services: ClientApplicationServices, host: Pick<ClientHost, "saveResource">) {
  let scope = services.sessions.getSnapshot().scope, roleId = "", lifetime = 0, readTicket = 0;
  let revision = "", pending: Promise<void> | undefined, dirty = false;
  let snapshot = { scope, roleId: "", entries: [] as ClientChatImageEntry[], selectedKey: "", latestKey: "", loading: false, error: "", action: "idle" as Action, notice: "" };
  const listeners = new Set<() => void>();
  // Only unresolved copies accepted in this owner lifetime are retained. This
  // is an action guard, not a replay journal or another collection of images.
  const uncertainCopies = new Set<string>();
  let copying: { key: string; scope: string } | undefined;
  const copyKey = (id: string, resourceId: string) => JSON.stringify([scope, id, resourceId]);
  let off: (() => void) | undefined;
  const publish = (next: typeof snapshot) => { snapshot = next; for (const listener of listeners) listener(); };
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
        const selectedKey = hasNewImage ? latestKey : resolveChatImageSelectionKey(entries, snapshot.selectedKey);
        const selected = entries.find(entry => entry.historyKey === selectedKey);
        const unknown = selected && uncertainCopies.has(copyKey(id, selected.resourceId));
        publish({ ...snapshot, entries, selectedKey, latestKey,
          ...(unknown ? { action: "unknown", notice: "添加结果待确认，请检查素材库；不会自动重发" }
            : selected && copying?.key === copyKey(id, selected.resourceId) ? { action: "saving" } : {}) });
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
    if (scope !== nextScope) { uncertainCopies.clear(); copying = undefined; }
    roleId = id; scope = nextScope; lifetime++; readTicket++; pending = undefined; revision = ""; dirty = false;
    publish({ scope, roleId, entries: [], selectedKey: "", latestKey: "", loading: false, error: "", action: "idle", notice: "" });
    void read();
  }
  function selected() { return snapshot.entries.find(entry => entry.historyKey === snapshot.selectedKey) ?? null; }
  async function action(kind: "save" | "add") {
    const entry = selected();
    if (!entry || !roleId || snapshot.action === "saving" || kind === "add" && uncertainCopies.has(copyKey(roleId, entry.resourceId))) return;
    const id = roleId, life = lifetime, resourceGeneration = services.resources.generation;
    const actionScope = scope, key = copyKey(id, entry.resourceId);
    if (kind === "add" && copying?.key === key) return;
    const current = () => lifetime === life && roleId === id && resourceGeneration === services.resources.generation;
    publish({ ...snapshot, action: "saving", notice: "" });
    let persisted = false;
    try {
      if (kind === "save") {
        const result = await host.saveResource(entry.resourceId);
        if (current()) publish({ ...snapshot, action: result.status, notice: result.status === "saved" ? "图片已保存" : result.status === "download-requested" ? "已请求下载图片" : "" });
      } else {
        copying = { key, scope: actionScope };
        const result = await services.request("roles.assets.add", { role_id: id, source: { kind: "message_image", resource_id: entry.resourceId } });
        persisted = true;
        uncertainCopies.delete(key);
        if (!current()) return;
        registerResponseMedia(result, services.resources.register);
        services.sessions.setRoles(roles => roles.map(role => role.id === id ? result.role : role));
        const refreshed = await services.sessions.refreshRoles();
        if (!current()) return;
        publish({ ...snapshot, action: refreshed ? "added" : "refresh-failed", notice: refreshed ? "已加入素材库" : "已加入素材库，角色列表刷新失败" });
      }
    } catch (failure) {
      if (kind === "add" && !persisted && isUncertainClientError(failure) && scope === actionScope) uncertainCopies.add(key);
      if (current()) publish({ ...snapshot, action: persisted ? "refresh-failed" : isUncertainClientError(failure) ? "unknown" : "failed",
        notice: persisted ? `已加入素材库，刷新失败：${errorMessage(failure)}` : isUncertainClientError(failure)
          ? kind === "add" ? "添加结果待确认，请检查素材库；不会自动重发" : "保存结果待确认，请检查下载记录"
          : errorMessage(failure) });
    } finally {
      if (copying?.key === key) {
        copying = undefined;
        // Returning to the same image may outlive the original view lease.
        // Settle only that image's action; never apply its older role snapshot.
        if (!current() && scope === actionScope && roleId === id && selected()?.resourceId === entry.resourceId) {
          const unknown = uncertainCopies.has(key);
          publish({ ...snapshot, action: persisted ? "added" : unknown ? "unknown" : "failed",
            notice: persisted ? "已加入素材库" : unknown ? "添加结果待确认，请检查素材库；不会自动重发" : "素材操作未完成" });
        }
      }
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
          if (copying?.scope === scope) uncertainCopies.add(copying.key);
          lifetime++; readTicket++; pending = undefined; revision = "";
          publish({ ...snapshot, loading: false, ...(copying ? { action: "unknown", notice: "添加结果待确认，请检查素材库；不会自动重发" } : { action: "idle" }) }); return;
        }
        if (notification.type === "resync") invalidate();
      });
      off = () => { stopState(); stopEvents(); off = undefined; };
    },
    activate, refresh: invalidate,
    dispose() { off?.(); lifetime++; readTicket++; pending = undefined; roleId = ""; revision = ""; },
    select(key: string) { if (snapshot.entries.some(entry => entry.historyKey === key)) publish({ ...snapshot, selectedKey: key }); },
    step(offset: number) { const index = snapshot.entries.findIndex(entry => entry.historyKey === snapshot.selectedKey); const entry = snapshot.entries[index + offset]; if (entry) publish({ ...snapshot, selectedKey: entry.historyKey }); },
    save: () => action("save"), add: () => action("add"),
  };
}
