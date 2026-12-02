import { useSyncExternalStore } from "react";
import { useClientHost } from "../platform/ClientHost";

/** Subscribe to delivery renewal without duplicating resource state in components. */
export function useClientResources() {
  const host = useClientHost();
  useSyncExternalStore(host.subscribeResources, host.resourceSnapshot, host.resourceSnapshot);
  return host;
}
