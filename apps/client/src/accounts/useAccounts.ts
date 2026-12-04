import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import { createAccountsController, type AccountsController } from "./accountsController";
/** Mount once above role pages and dialogs, retaining all independently edited accounts. */
export function useAccountsController(services: ClientApplicationServices, ready: boolean) {
  const owner = useMemo(() => createAccountsController(services), [services]);
  useEffect(() => { owner.connect(ready); }, [owner, ready]);
  useEffect(() => () => owner.dispose(), [owner]);
  return owner;
}
/** Subscribe to the same root owner from either shell or a portable view. */
export function useAccountsState(owner: AccountsController) { return useSyncExternalStore(owner.subscribe, owner.getSnapshot); }
