import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import { createPluginCatalogController, type PluginCatalogController } from "./pluginCatalogController";
import { createPluginTrustController, type PluginTrustController } from "./pluginTrustController";

/** Safe catalog owner mounted beside, rather than replacing, native plugin bootstrap. */
export function usePluginCatalogController(services: ClientApplicationServices, ready: boolean) {
  const owner = useMemo(() => createPluginCatalogController(services), [services]);
  useEffect(() => { owner.connect(ready); }, [owner, ready]);
  useEffect(() => () => owner.dispose(), [owner]);
  return owner;
}

/** A single root confirmation owner; Windows feeds its existing startup/manual queue. */
export function usePluginTrustController(services: ClientApplicationServices, catalog: PluginCatalogController) {
  const owner = useMemo(() => createPluginTrustController(services, catalog), [services, catalog]);
  useEffect(() => () => owner.dispose(), [owner]);
  return owner;
}

/** Subscribe to an installed catalog without creating a private roster reader. */
export function usePluginCatalogState(owner: PluginCatalogController) {
  return useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
}

/** Read the same immutable trust decision shown by either shell. */
export function usePluginTrustState(owner: PluginTrustController) {
  return useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
}
