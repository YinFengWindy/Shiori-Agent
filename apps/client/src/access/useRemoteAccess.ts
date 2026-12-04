import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import { createRemoteAccessController, type RemoteAccessController } from "./remoteAccessController";

/** Mount above settings routes so submitted work and typed drafts survive navigation. */
export function useRemoteAccessController(services: ClientApplicationServices, ready: boolean) {
  const owner = useMemo(() => createRemoteAccessController(services), [services]);
  useEffect(() => { owner.connect(ready); }, [owner, ready]);
  useEffect(() => () => owner.dispose(), [owner]);
  return owner;
}

/** Read the exact root owner; a page never creates a second listener draft. */
export function useRemoteAccessState(owner: RemoteAccessController) {
  return useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
}
