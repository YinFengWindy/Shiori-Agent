import { useCallback, useEffect } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ClientSessionStore } from "../session/clientSessionStore";
import { useClientSessionSnapshot } from "../session/useClientSessionSnapshot";
import type { ChatSendRequest } from "../shared/types";
import { useClientApplication } from "./ClientApplication";

// A lease only controls observation cleanup; all business state remains in the store.
const observationOwners = new WeakMap<ClientSessionStore, object>();

/** Select and act on one conversation through the connection's existing owner. */
export function useClientConversation({ roleId, ready, visible }: { roleId: string; ready: boolean; visible: boolean }) {
  const { sessions } = useClientApplication();
  const snapshot = useClientSessionSnapshot(sessions);
  const latest = useLatestRef({ roleId, ready });
  const session = snapshot.sessions[roleId] ?? null;
  const loaded = session !== null;
  useEffect(() => {
    const lease = {};
    observationOwners.set(sessions, lease);
    sessions.observeRole(roleId, ready && visible && loaded);
    return () => {
      // An older view may unmount after its replacement has started observing.
      if (observationOwners.get(sessions) !== lease) return;
      observationOwners.delete(sessions);
      sessions.observeRole("", false);
    };
  }, [sessions, roleId, ready, visible, loaded]);
  const available = useCallback(() => Boolean(roleId && latest.current.ready && latest.current.roleId === roleId), [latest, roleId]);
  const send = useCallback((request: ChatSendRequest) => available() ? sessions.send(roleId, request) : Promise.resolve(false), [sessions, roleId, available]);
  const cancel = useCallback(() => available() ? sessions.cancel(roleId) : Promise.resolve(false), [sessions, roleId, available]);
  const retry = useCallback((key: string) => available() ? sessions.retry(roleId, key) : Promise.resolve(false), [sessions, roleId, available]);
  const loadOlder = useCallback((sessionKey: string) => {
    // Pagination callbacks can outlive the view that requested them.
    if (!available() || sessionKey !== sessions.readSession(roleId)?.key) return Promise.resolve(false);
    return sessions.loadOlder(roleId);
  }, [sessions, roleId, available]);
  const refresh = useCallback(() => available() ? sessions.sync(roleId) : Promise.resolve(null), [sessions, roleId, available]);
  return {
    reportRead: sessions.reportRead,
    role: snapshot.roles.find(role => role.id === roleId) ?? null,
    session,
    error: snapshot.errors[roleId] ?? "",
    sending: Boolean(snapshot.turns[roleId]),
    cancelling: Boolean(snapshot.turns[roleId]?.cancelling),
    send, cancel, retry, loadOlder, refresh,
  };
}

/** The shared conversation selection and actions, inferred from their owning store. */
export type ClientConversation = ReturnType<typeof useClientConversation>;
