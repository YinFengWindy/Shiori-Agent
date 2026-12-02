import type { ClientRole } from "../api/responses.generated";
import type { SessionPayload } from "@yinfengwindy/shiori-sdk";

/** Connection-local ownership of a running role reply. */
export type ClientTurn = { turnId: string; cancelling: boolean };
/** The only client-owned snapshot of role conversations and their visible status. */
export type ClientSessionState = {
  scope: string;
  roles: ClientRole[];
  sessions: Record<string, SessionPayload>;
  turns: Record<string, ClientTurn>;
  errors: Record<string, string>;
  unreadCounts: Record<string, number>;
};

/** Immutable external state; unchanged reads retain their identity. */
export function createClientSessionState() {
  let snapshot: ClientSessionState = { scope: "", roles: [], sessions: {}, turns: {}, errors: {}, unreadCounts: {} };
  const listeners = new Set<() => void>();
  function update(next: ClientSessionState) {
    if (next === snapshot) return;
    snapshot = next;
    for (const listener of listeners) listener();
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    update,
    reset(scope = snapshot.scope) { update({ scope, roles: [], sessions: {}, turns: {}, errors: {}, unreadCounts: {} }); },
  };
}
