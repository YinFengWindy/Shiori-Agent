import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { PluginCatalogController } from "./pluginCatalogController";
import { createPluginConfigController, type PluginConfigController } from "./pluginConfigController";

/** One root workspace for all independently edited exact plugin/schema targets. */
export function usePluginConfigController(services: ClientApplicationServices, catalog: PluginCatalogController) {
  const owner = useMemo(() => createPluginConfigController(services, catalog), [services, catalog]);
  useEffect(() => () => owner.dispose(), [owner]);
  return owner;
}

/** A schema view never creates a private bridge controller or flushes on unmount. */
export function usePluginConfigState(owner: PluginConfigController) {
  return useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
}
