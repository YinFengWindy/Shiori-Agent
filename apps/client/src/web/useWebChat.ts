import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ChatSendRequest, ChatSession } from "../shared/types";
import { isRecord } from "../shared/isRecord";
import { WebConnection, publicJson, ConnectionError } from "./connection";
import { parseRoles, parseSession, registerMessageMedia, type WebRole } from "./projection";
import { createChatSession } from "../session/createChatSession";
import { createChatTransport } from "../session/protocolAdapter";
import { clearChatDraftScope } from "../chat/chatDraftStore";
import { settleOperationDraft } from "../session/settleOperationDraft";
import { clearChatAttachmentScope } from "../chat/chatAttachmentPreparation";
import { WebChatMemory } from "./webChatMemory";

/** Authentication and screen selection only; both hosts use the same session owners. */
export function useWebChat() {
  const [status, setStatus] = useState<"connecting" | "pairing" | "ready" | "offline">("connecting");
  const [error, setError] = useState("");
  const [roles, setRoles] = useState<WebRole[]>([]);
  const [roleId, setRoleId] = useState("");
  const [session, setSession] = useState<ChatSession | null>(null);
  const [sending, setSending] = useState(false);
  const [instanceId, setInstanceId] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const model = useMemo(() => new WebChatMemory(), []);
  const media = model.media;
  const [pairToken] = useState(() => {
    const ticket = new URLSearchParams(location.hash.slice(1)).get("ticket") ?? location.hash.slice(1);
    if (location.hash) history.replaceState(null, "", location.pathname);
    return ticket;
  });
  const connection = useMemo(() => new WebConnection(() => setStatus("offline")), []);
  const owner = useMemo(() => createChatSession(createChatTransport({
    scope: () => { if (!model.scope) throw new ConnectionError("设备未配对", false, "unauthorized"); return model.scope; },
    request: (method, payload) => {
      const request = { ...payload };
      // Public cancel identifies the role; the private session key never crosses.
      if (method === "chat.cancel") delete request.session_key;
      return connection.request(method, request);
    },
    session: payload => parseSession(payload, media),
    message: item => registerMessageMedia(item, media),
    uncertain: error => !(error instanceof ConnectionError) || error.uncertain,
  }), {
    read: id => model.sessions.get(id) ?? null,
    write: (id, next) => { model.sessions.set(id, next); if (model.roleId === id) setSession(next); },
    activeRole: () => model.roleId,
    turn: (id, value) => { if (value) model.turns.add(id); else model.turns.delete(id); if (model.roleId === id) setSending(Boolean(value)); },
    report: setError,
    invalidateSessions: () => { model.sessions.clear(); },
    accepted: operation => settleOperationDraft(`${JSON.stringify(model.scope)}:role:${operation.roleId}`, operation),
  }, window.localStorage), [connection, media, model]);
  function clearAuthorization() {
    if (model.scope) { owner.revoke(model.scope); clearChatDraftScope(model.scope); clearChatAttachmentScope(model.scope); }
    model.clear(); connection.close(); setRoleId(""); setSession(null); setRoles([]); setSending(false); setInstanceId(""); setDeviceId("");
  }
  function report(error: unknown) { setError(error instanceof Error ? error.message : String(error)); }
  async function refreshRoles() { const result = await connection.request("roles.list", {}); setRoles(parseRoles(result.roles)); }
  const callbacks = useLatestRef({ refreshRoles, report });
  useEffect(() => {
    let previewRefresh: ReturnType<typeof setTimeout> | undefined;
    const off = connection.subscribe(event => {
      if (event.method === "roles.updated") { void callbacks.current.refreshRoles().catch(callbacks.current.report); return; }
      if ((event.method === "session.updated" || event.method === "chat.message") && previewRefresh === undefined) {
        previewRefresh = setTimeout(() => {
          previewRefresh = undefined;
          void callbacks.current.refreshRoles().catch(callbacks.current.report);
        }, 1000);
      }
      owner.receive(event);
    });
    return () => { if (previewRefresh !== undefined) clearTimeout(previewRefresh); off(); owner.reset(); connection.close(); };
  }, [connection, owner, callbacks]);
  async function connect() {
    const generation = model.advance();
    setStatus("connecting"); setError("");
    try {
      const auth = await publicJson("/api/session");
      if (generation !== model.generation) return;
      if (typeof auth.instance_id !== "string" || !isRecord(auth.device) || typeof auth.device.id !== "string") throw new Error("设备身份无效");
      const nextScope = `${auth.instance_id}:${auth.device.id}`;
      if (model.scope && model.scope !== nextScope) clearAuthorization();
      model.identify(nextScope); setInstanceId(auth.instance_id); setDeviceId(auth.device.id);
      owner.reset(); model.clearTurns(); setSending(false);
      const ready = await connection.connect();
      if (generation !== model.generation) return;
      if (ready.instance_id !== auth.instance_id || !isRecord(ready.device) || ready.device.id !== auth.device.id) throw new ConnectionError("连接实例已改变，请重新配对", false, "unauthorized");
      await refreshRoles();
      if (generation !== model.generation) return;
      if (model.roleId) await owner.sync(model.roleId);
      if (generation === model.generation) setStatus("ready");
    } catch (error) {
      if (generation !== model.generation) return;
      if (error instanceof ConnectionError && error.code === "unauthorized") {
        const previouslyAuthorized = Boolean(model.scope);
        clearAuthorization(); setStatus("pairing");
        if (!previouslyAuthorized && pairToken) { setError(""); return; }
      } else setStatus("offline");
      report(error);
    }
  }
  const reconnect = useEffectEvent(connect);
  useEffect(() => { void reconnect(); return () => { model.advance(); }; }, [model]);
  useEffect(() => { if (status !== "offline") return; const timer = setTimeout(() => { void reconnect(); }, 3000); return () => clearTimeout(timer); }, [status]);
  async function pair(name: string) {
    setError("");
    try { await publicJson("/api/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket: pairToken, name }) }); await connect(); }
    catch (error) { report(error); }
  }
  async function openRole(id: string) {
    model.select(id); setRoleId(id); setSession(model.sessions.get(id) ?? null); setSending(model.turns.has(id));
    await owner.sync(id);
  }
  async function send(request: ChatSendRequest) { return status === "ready" && Boolean(model.roleId) ? owner.send(model.roleId, request) : false; }
  async function cancel() { if (model.roleId) await owner.cancel(model.roleId); }
  async function loadOlder() { return model.roleId ? owner.loadOlder(model.roleId) : false; }
  async function refreshSession(): Promise<void> { if (model.roleId) await owner.sync(model.roleId); }
  return { status, error, setError, roles, roleId, session, instanceId, deviceId, draftScope: `${instanceId}:${deviceId}`, media, pairToken, pair, connect, openRole,
    back: () => { model.select(""); setRoleId(""); }, send, cancel, loadOlder, refreshSession, sending };
}
