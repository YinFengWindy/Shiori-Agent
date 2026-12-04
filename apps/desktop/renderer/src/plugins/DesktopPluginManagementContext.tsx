import { createContext, useContext, type ReactNode } from "react";
import type { PluginCatalogController } from "../../../../client/src/plugins/pluginCatalogController";
import type { PluginTrustController } from "../../../../client/src/plugins/pluginTrustController";
import type { PluginPackageController } from "../../../../client/src/plugins/pluginPackageController";
import type { PluginConfigController, PluginConfigTarget } from "../../../../client/src/plugins/pluginConfigController";
import type { ClientPluginCatalogEntry } from "../../../../client/src/api/responses.generated";

type DesktopPluginOwners = {
  catalog: PluginCatalogController; trust: PluginTrustController; packages: PluginPackageController;
  config: PluginConfigController; configTarget: PluginConfigTarget | null;
  selectedEntryRef: string | null;
  selectEntry(entryRef: string | null): Promise<void>;
  openConfig(entry: ClientPluginCatalogEntry): Promise<void>;
};
const DesktopPluginManagementContext = createContext<DesktopPluginOwners | null>(null);

/** Native registry pages read the same public owners mounted above navigable content. */
export function DesktopPluginManagementProvider({ owners, children }: { owners: DesktopPluginOwners; children: ReactNode }) {
  return <DesktopPluginManagementContext.Provider value={owners}>{children}</DesktopPluginManagementContext.Provider>;
}

/** Private bootstrap remains independent; management uses the connected instance owners. */
export function useDesktopPluginOwners() {
  const owners = useContext(DesktopPluginManagementContext);
  if (!owners) throw new Error("Desktop plugin owners are unavailable");
  return owners;
}
