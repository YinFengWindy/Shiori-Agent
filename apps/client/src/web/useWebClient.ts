import { androidRequest, hasAndroidHost } from "../android/nativeBridge";
import { createChatContextOwner } from "../chat/chatContextOwner";
import { createWebFiles } from "./webFiles";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { isRecord } from "../shared/isRecord";
import { WebConnection, publicJson } from "./connection";
import { ClientApiError, createClientApi } from "../api/clientApi";
import { createClientSessionStore } from "../session/clientSessionStore";
import { clearChatDraftScope } from "../chat/chatDraftStore";
import { clearChatAttachmentScope } from "../chat/chatAttachmentPreparation";
import { createWebAuthorization } from "./webAuthorization";

/** Owns the browser connection and authorization; route changes never replace business owners. */
export function useWebClient({ roleId, onAuthorizationChanged }: { roleId: string; onAuthorizationChanged(): void }) {
  const [status, setStatus] = useState<"connecting" | "pairing" | "ready" | "offline">("connecting");
  const [authError, setAuthError] = useState("");
  const [lifetime, setLifetime] = useState(() => crypto.randomUUID());
  const roleRef = useLatestRef(roleId);
  const resetRoute = useLatestRef(onAuthorizationChanged);
  const [nativeNotifications, setNativeNotifications] = useState(false);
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
  const context = useMemo(() => createChatContextOwner({ request: api.request, sessions: store }), [api, store]);
  useEffect(() => { context.start(); return () => context.dispose(); }, [context]);
  const services = useMemo(() => ({ request: api.request, sessions: store, subscribeEvents: store.subscribeEvents, resources: media, context }), [api, store, media, context]);
  function clearAuthorization() {
    if (authorization.scope) {
      clearChatDraftScope(authorization.scope);
      clearChatAttachmentScope(authorization.scope);
    }
    setNativeNotifications(false);
    store.revoke(); authorization.clear(); files.dispose(); connection.close();
    resetRoute.current();
    setLifetime(crypto.randomUUID()); setIdentity({ instanceId: "", deviceId: "" });
  }
  function report(error: unknown) { setAuthError(error instanceof Error ? error.message : String(error)); }
  useEffect(() => {
    const off = connection.subscribe(store.receive);
    return () => { off(); store.disconnect(); connection.close(); };
  }, [connection, store]);
  useEffect(() => () => files.dispose(), [files]);
  async function connect(pairingMessage = "") {
    const generation = authorization.advance();
    store.disconnect(); connection.close();
    if (!pairingMessage) setStatus("connecting");
    setAuthError("");
    try {
      const auth = await publicJson("/api/session");
      if (generation !== authorization.generation) return;
      if (typeof auth.instance_id !== "string" || !isRecord(auth.device) || typeof auth.device.id !== "string") throw new Error("设备身份无效");
      const nextScope = `${auth.instance_id}:${auth.device.id}`;
      const changed = Boolean(authorization.scope && authorization.scope !== nextScope);
      if (changed) clearAuthorization();
      authorization.identify(nextScope);
      const nextIdentity = { instanceId: auth.instance_id, deviceId: auth.device.id };
      setIdentity(nextIdentity);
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
      if (generation !== authorization.generation) return;
      if (hasAndroidHost()) {
        const info = await androidRequest("info", {});
        if (generation !== authorization.generation) return;
        if (info.capabilities?.connectionReady) {
          const receipt = await androidRequest("connectionReady", info.capabilities.companion === true ? nextIdentity : {});
          if (!receipt.accepted) throw new Error("登录已取消，请重新选择实例");
          if (generation === authorization.generation) setNativeNotifications(info.capabilities.notifications === true);
        }
      }
      if (generation === authorization.generation) setStatus("ready");
    } catch (error) {
      if (generation !== authorization.generation) return;
      if (error instanceof ClientApiError && error.code === "unauthorized") {
        const previouslyAuthorized = Boolean(authorization.scope);
        clearAuthorization(); setStatus("pairing");
        if (!previouslyAuthorized) { setAuthError(pairingMessage); return; }
      } else {
        // A failed session lookup cannot move an unpaired phone into the offline workspace.
        setStatus(pairingMessage && !authorization.scope ? "pairing" : "offline");
      }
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
    } catch (error) {
      // A cookie may already have been issued. Read the session before asking for another scan.
      // The pairing endpoint also returns 401 for a rejected origin, so keep the ticket for retry.
      const message = error instanceof ClientApiError && error.code === "unauthorized"
        ? "配对未获授权。请确认电脑地址，或在电脑端生成新的配对二维码。"
        : error instanceof Error ? error.message : String(error);
      await connect(message);
      return;
    }
    await connect();
  }
  return {
    status, authError, services, files, nativeNotifications, ...identity, media, pairToken, pair, connect, lifetime,
    authorization,
  };
}

/** The browser adapter keeps its existing owners alive across navigation. */
export type WebClient = ReturnType<typeof useWebClient>;
