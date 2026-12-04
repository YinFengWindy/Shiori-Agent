import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import { createRoleTasksController } from "./roleTasksController";
/** Visible-panel reads stop with the actual shell visibility and authorization. */
export function useRoleTasksController(services: ClientApplicationServices) {
  const owner = useMemo(() => createRoleTasksController(services), [services]);
  useEffect(() => () => owner.dispose(), [owner]);
  return owner;
}
/** Attach a visible reader to the root owner; unmount never forgets accepted cancellation. */
export function useRoleTasks({ owner, activeRoleId, bridgeReady, enabled }: { owner: ReturnType<typeof createRoleTasksController>; activeRoleId: string; bridgeReady: boolean; enabled: boolean }) {
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
  useEffect(() => { owner.setVisible(activeRoleId, bridgeReady && enabled); return () => owner.setVisible(activeRoleId, false); }, [owner, activeRoleId, bridgeReady, enabled]);
  return { ...state, cancel: owner.cancel, clearError: owner.clearError, refresh: owner.refresh };
}
