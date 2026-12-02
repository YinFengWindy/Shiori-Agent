import { createWebFiles } from "./webFiles";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ChatSendRequest } from "../shared/types";
import { isRecord } from "../shared/isRecord";
import { WebConnection, publicJson } from "./connection";
import { ClientApiError, createClientApi } from "../api/clientApi";
import { createClientSessionStore } from "../session/clientSessionStore";
import { useClientSessionSnapshot } from "../session/useClientSessionSnapshot";
import { clearChatDraftScope } from "../chat/chatDraftStore";
import { clearChatAttachmentScope } from "../chat/chatAttachmentPreparation";
import { createWebAuthorization } from "./webAuthorization";

/** Authentication, device resources and navigation; the shared store owns business state. */
export function useWebChat() {
  const [status, setStatus] = useState<"connecting" | "pairing" | "ready" | "offline">("connecting");
  const [authError, setAuthError] = useState("");
  const [roleId, setRoleId] = useState("");
  const roleRef = useLatestRef(roleId);
  const [identity, setIdentity] = useState({ instanceId: "", deviceId: "" });
  const authorization = useMemo(() => createWebAuthorization(), []);
  const media = authorization.media;
  const [pairToken] = useState(() => {
    const ticket = new URLSearchParams(location.hash.slice(1)).get("ticket") ?? location.hash.slice(1);
    if (location.hash) history.replaceState(null, "", location.pathname);
    return ticket;
  });
  const connection = useMemo(() => new WebConnection(() => setStatus("offline")), []);
  const api = useMemo(() => createClientApi((method, payload) => connection.request(method, payload)), [connection]);
  const store = useMemo(() => createClientSessionStore({
    request: api.request, storage: window.localStorage,
    scope: () => {
      if (!authorization.scope) throw new ClientApiError("设备未配对", "unauthorized", "rejected");
      return authorization.scope;
    },
    onMedia: authorization.registerMedia,
  }), [api, authorization]);
  const files = useMemo(() => createWebFiles(api.request, media), [api, media]);
  const snapshot = useClientSessionSnapshot(store);
  function clearAuthorization() {
    if (authorization.scope) {
      clearChatDraftScope(authorization.scope);
      clearChatAttachmentScope(authorization.scope);
    }
    store.revoke(); authorization.clear(); connection.close();
    setRoleId(""); setIdentity({ instanceId: "", deviceId: "" });
  }
  function report(error: unknown) { setAuthError(error instanceof Error ? error.message : String(error)); }
  useEffect(() => {
    const off = connection.subscribe(store.receive);
    return () => { off(); store.disconnect(); connection.close(); };
  }, [connection, store]);
  useEffect(() => {
    const observe = () => store.observeRole(roleId, document.visibilityState !== "hidden");
    observe();
    document.addEventListener("visibilitychange", observe);
    return () => document.removeEventListener("visibilitychange", observe);
  }, [roleId, store]);
  async function connect() {
    const generation = authorization.advance();
    store.disconnect(); connection.close(); setStatus("connecting"); setAuthError("");
    try {
      const auth = await publicJson("/api/session");
      if (generation !== authorization.generation) return;
      if (typeof auth.instance_id !== "string" || !isRecord(auth.device) || typeof auth.device.id !== "string") throw new Error("设备身份无效");
      const nextScope = `${auth.instance_id}:${auth.device.id}`;
      const changed = Boolean(authorization.scope && authorization.scope !== nextScope);
      if (changed) clearAuthorization();
      authorization.identify(nextScope);
      setIdentity({ instanceId: auth.instance_id, deviceId: auth.device.id });
      const ready = await connection.connect();
      if (generation !== authorization.generation) return;
      if (ready.instance_id !== auth.instance_id || !isRecord(ready.device) || ready.device.id !== auth.device.id
        || typeof ready.connection_id !== "string" || typeof ready.epoch !== "string") {
        throw new ClientApiError("连接实例已改变，请重新配对", "unauthorized", "rejected");
      }
      store.resetConnection({ connectionId: ready.connection_id, epoch: ready.epoch });
      const roles = await store.refreshRoles();
      if (generation !== authorization.generation) return;
      if (roles === null) { setStatus("offline"); return; }
      if (!changed && roleRef.current) await store.sync(roleRef.current);
      if (generation === authorization.generation) setStatus("ready");
    } catch (error) {
      if (generation !== authorization.generation) return;
      if (error instanceof ClientApiError && error.code === "unauthorized") {
        const previouslyAuthorized = Boolean(authorization.scope);
        clearAuthorization(); setStatus("pairing");
        if (!previouslyAuthorized && pairToken) { setAuthError(""); return; }
      } else setStatus("offline");
      report(error);
    }
  }
  const reconnect = useEffectEvent(connect);
  useEffect(() => { void reconnect(); return () => { authorization.advance(); }; }, [authorization]);
  useEffect(() => {
    if (status !== "offline") return;
    store.disconnect();
    const timer = setTimeout(() => { void reconnect(); }, 3000);
    return () => clearTimeout(timer);
  }, [status, store]);
  async function pair(name: string) {
    setAuthError("");
    try {
      await publicJson("/api/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket: pairToken, name }) });
      await connect();
    } catch (error) { report(error); }
  }
  async function openRole(id: string) {
    setRoleId(id); store.observeRole(id, document.visibilityState !== "hidden");
    await store.sync(id);
  }
  async function send(request: ChatSendRequest) { return status === "ready" && roleId ? store.send(roleId, request) : false; }
  async function cancel() { if (status === "ready" && roleId) await store.cancel(roleId); }
  async function retry(errorKey: string) { if (status === "ready" && roleId) await store.retry(roleId, errorKey); }
  async function loadOlder() { return status === "ready" && roleId ? store.loadOlder(roleId) : false; }
  async function refreshSession(): Promise<void> { if (status === "ready" && roleId) await store.sync(roleId); }
  const active = snapshot.turns[roleId];
  return {
    status, error: authError || snapshot.errors[roleId] || snapshot.errors[""] || "",
    setError: (message: string) => store.report(message, roleId),
    roles: snapshot.roles, roleId, session: snapshot.sessions[roleId] ?? null,
    api, files, ...identity, draftScope: snapshot.scope, media, pairToken, pair, connect, openRole,
    back: () => { store.observeRole(""); setRoleId(""); }, send, cancel, retry, loadOlder, refreshSession,
    sending: Boolean(active), cancelling: active?.cancelling ?? false, unreadCounts: snapshot.unreadCounts,
  };
}
