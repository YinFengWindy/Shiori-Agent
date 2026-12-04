import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import { createPhoneWorkspace, type PhoneWorkspaceOwner } from "./phoneWorkspace";
/** Install above all keyed shell pages; closing views does not forget accepted writes. */
export function usePhoneWorkspace(services: ClientApplicationServices, ready: boolean) {
  const owner = useMemo(() => createPhoneWorkspace(services), [services]);
  useEffect(() => { owner.connect(ready); }, [owner, ready]);
  useEffect(() => () => owner.dispose(), [owner]);
  return owner;
}
/** Subscribe from either shell to the one external-conversation workspace. */
export function usePhoneWorkspaceState(owner: PhoneWorkspaceOwner) {
  return useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
}
