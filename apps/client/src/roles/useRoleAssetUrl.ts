import { useSyncExternalStore } from "react";
import { useClientHost } from "../platform/ClientHost";
/** Subscribe to the one resource cache while resolving a formal resource or prepared attachment. */
export function useRoleAssetUrl() {
  const host = useClientHost();
  useSyncExternalStore(host.subscribeResources, host.resourceSnapshot, host.resourceSnapshot);
  return (reference: string) => reference ? host.assetUrl(reference) : "";
}
