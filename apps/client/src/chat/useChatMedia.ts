import { useEffect, useState, useSyncExternalStore } from "react";
import { useClientApplication } from "../application/ClientApplication";
import { useClientHost } from "../platform/ClientHost";
import { createChatMediaOwner } from "./chatMediaOwner";

/** One media owner per shell, kept above its panels and lightbox. */
export function useChatMedia(roleId: string, ready: boolean) {
  const services = useClientApplication(), host = useClientHost();
  const [owner] = useState(() => createChatMediaOwner(services, host));
  const state = useSyncExternalStore(services.sessions.subscribe, services.sessions.getSnapshot, services.sessions.getSnapshot);
  const snapshot = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
  useEffect(() => { owner.start(); return owner.dispose; }, [owner]);
  useEffect(() => { owner.activate(ready ? roleId : ""); }, [owner, roleId, ready, state.scope]);
  const current = snapshot.scope === state.scope && snapshot.roleId === roleId && ready;
  const entries = current ? snapshot.entries : [];
  const selectedIndex = entries.findIndex(entry => entry.historyKey === snapshot.selectedKey);
  const selectedEntry = entries[selectedIndex] ?? null;
  return { ...snapshot, entries, selectedEntry, selectedIndex, previous: () => owner.step(-1), next: () => owner.step(1),
    select: owner.select, refresh: owner.refresh, save: owner.save, add: owner.add,
    canPrevious: selectedIndex > 0, canNext: selectedIndex >= 0 && selectedIndex < entries.length - 1 };
}
