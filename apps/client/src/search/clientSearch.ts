import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientResponseMap, ClientRole } from "../api/responses.generated";
import type { ClientRequest } from "../api/clientApi";
import type { ClientSessionStore } from "../session/clientSessionStore";

type Hit = ClientResponseMap["session.search"]["results"][number];
/** Display projection of either a current role or a formally decoded FTS hit. */
export type RoleSearchResult = {
  roleId: string; roleName: string; avatarResourceId: string; sessionKey: string;
  matchedField: "role" | "message"; matchedMessageId: string | null;
  matchedMessagePreview: string; matchedMessageTimestamp: string | null;
};
/** Role names and avatars always come from the sole current role cache. */
export function createRoleSearchResults(roles: readonly ClientRole[], hits: readonly Hit[], query: string): RoleSearchResult[] {
  const value = query.trim().toLowerCase();
  if (!value) return [];
  const roleResult = (role: ClientRole): RoleSearchResult => ({ roleId: role.id, roleName: role.name,
    avatarResourceId: role.avatar_resource?.id ?? "", sessionKey: `role:${role.id}`,
    matchedField: "role", matchedMessageId: null, matchedMessagePreview: `角色 ${role.name}`, matchedMessageTimestamp: null });
  return [...roles.filter(role => role.name.toLowerCase().includes(value)).map(roleResult), ...hits.flatMap(hit => {
    const role = roles.find(item => item.id === hit.role_id);
    return role ? [{ ...roleResult(role), sessionKey: hit.session_key, matchedField: "message" as const,
      matchedMessageId: hit.id, matchedMessagePreview: hit.preview, matchedMessageTimestamp: hit.timestamp }] : [];
  })];
}

/** Bounded FTS pages with explicit loading/error and last-query ownership. */
export function createClientSearch(options: { request: ClientRequest; sessions: ClientSessionStore }) {
  let generation = 0, opened = false, scope = options.sessions.getSnapshot().scope;
  let snapshot = { scope, query: "", hits: [] as Hit[], loading: false, error: "", total: 0, hasMore: false, offset: 0 };
  const listeners = new Set<() => void>();
  function publish(next: typeof snapshot) { snapshot = next; for (const listener of listeners) listener(); }
  async function read(more: boolean) {
    if (!opened || !snapshot.query || snapshot.loading || more && !snapshot.hasMore) return;
    const ticket = generation, query = snapshot.query, offset = more ? snapshot.offset : 0;
    publish({ ...snapshot, loading: true, error: "" });
    try {
      const result = await options.request("session.search", { query, limit: 60, offset });
      if (ticket !== generation || scope !== options.sessions.getSnapshot().scope) return;
      publish({ ...snapshot, hits: more ? [...snapshot.hits, ...result.results] : result.results, loading: false,
        total: result.total_count, hasMore: result.has_more, offset: offset + result.results.length });
    } catch (failure) {
      if (ticket === generation) publish({ ...snapshot, loading: false, error: errorMessage(failure) });
    }
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    setQuery(query: string, open: boolean) {
      const nextScope = options.sessions.getSnapshot().scope, value = query.trim();
      if (scope === nextScope && opened === open && snapshot.query === value) return;
      generation++; scope = nextScope; opened = open;
      publish({ scope, query: value, hits: [], loading: false, error: "", total: 0, hasMore: false, offset: 0 });
      void read(false);
    },
    more: () => read(true), retry: () => read(snapshot.hits.length > 0),
    dispose() { generation++; listeners.clear(); },
  };
}
