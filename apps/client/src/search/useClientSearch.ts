import { useEffect, useState, useSyncExternalStore } from "react";
import { useClientApplication } from "../application/ClientApplication";
import { createClientSearch, createRoleSearchResults } from "./clientSearch";

/** Shared search lifetime; closing, identity changes and newer queries revoke old reads. */
export function useClientSearch({ open, query }: { open: boolean; query: string }) {
  const services = useClientApplication();
  const state = useSyncExternalStore(services.sessions.subscribe, services.sessions.getSnapshot, services.sessions.getSnapshot);
  const [owner] = useState(() => createClientSearch(services));
  const snapshot = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
  useEffect(() => { owner.setQuery(query, open); return () => owner.setQuery("", false); }, [owner, query, open, state.scope]);
  const current = open && snapshot.scope === state.scope && snapshot.query === query.trim();
  return { ...snapshot, results: current ? createRoleSearchResults(state.roles, snapshot.hits, query) : [], more: owner.more, retry: owner.retry };
}
