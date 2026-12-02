import { useSyncExternalStore } from "react";
import type { ClientSessionStore } from "./clientSessionStore";

/** Subscribe directly to the shared business owner, without mirroring it in React state. */
export function useClientSessionSnapshot(store: ClientSessionStore) {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
