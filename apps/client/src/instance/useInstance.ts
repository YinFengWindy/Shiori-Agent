import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import { createInstanceController, type InstanceController } from "./instanceController";
import type { HostActionsController } from "./hostActionsController";

/** One connected backend and Windows parent owner for About and plugin restart actions. */
export function useInstanceController(services: ClientApplicationServices, ready: boolean) {
  const owner = useMemo(() => createInstanceController(services), [services]);
  useEffect(() => { owner.connect(ready); }, [owner, ready]);
  useEffect(() => () => owner.dispose(), [owner]);
  return owner;
}

/** Subscribe without creating another instance or main action lifetime. */
export function useInstanceState(owner: InstanceController) {
  return useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
}

/** Confirmation and original operations stay shared across all action entry points. */
export function useHostActionsState(owner: HostActionsController) {
  return useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
}
