import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientHost } from "../platform/ClientHost";
import type { PluginCatalogController } from "./pluginCatalogController";
import { createPluginPackageController, type PluginPackageController } from "./pluginPackageController";

/** Keep prepared packages and accepted journals above plugin routes and dialogs. */
export function usePluginPackageController(services: ClientApplicationServices, host: ClientHost, catalog: PluginCatalogController) {
  const owner = useMemo(() => createPluginPackageController(services, host, catalog), [services, host, catalog]);
  useEffect(() => () => owner.dispose(), [owner]);
  return owner;
}

/** Views subscribe to the same exact preparation and original operation records. */
export function usePluginPackageState(owner: PluginPackageController) {
  return useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
}
