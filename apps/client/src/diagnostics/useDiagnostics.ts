import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientHost } from "../platform/ClientHost";
import type { InstanceController } from "../instance/instanceController";
import { createDiagnosticsController, type DiagnosticsController } from "./diagnosticsController";

/** Keep the report while settings pages navigate; the root owns eventual release. */
export function useDiagnosticsController(services: ClientApplicationServices, host: ClientHost, instance: InstanceController) {
  const owner = useMemo(() => createDiagnosticsController(services, host, instance), [services, host, instance]);
  useEffect(() => () => owner.dispose(), [owner]);
  return owner;
}

/** Read collection and device-save outcomes from the same report owner. */
export function useDiagnosticsState(owner: DiagnosticsController) {
  return useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
}
