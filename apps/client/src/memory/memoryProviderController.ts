import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientMemoryProvider } from "../api/responses.generated";
/** Provider activation owns read lifetimes; a reconnect is distinct from resource generation. */
export function createMemoryProviderController(services: ClientApplicationServices) {
 let state = { provider: null as ClientMemoryProvider | null, lifetime: 0, refreshKey: 0, loading: false, error: "", connected: true };
 let ticket = 0;
 const listeners = new Set<() => void>(), publish = (next: typeof state) => { state = next; listeners.forEach(fn => fn()); };
 async function refresh() {
  if (!state.connected) return;
  const read = ++ticket;
  publish({ ...state, loading: true, error: "" });
  try {
   const provider = await services.request("memory.provider", {});
   if (read !== ticket) return;
   const changed = state.provider?.provider_revision !== provider.provider_revision;
   publish({ ...state, provider, lifetime: state.lifetime + (changed ? 1 : 0), refreshKey: state.refreshKey + 1, error: "" });
  } catch (error) { if (read === ticket) publish({ ...state, error: errorMessage(error) }); }
  finally { if (read === ticket) publish({ ...state, loading: false }); }
 }
 const off = services.subscribeEvents(notification => {
  if (notification.type === "disconnected" || notification.type === "revoked") { ticket++; publish({ ...state, provider: null, lifetime: state.lifetime + 1, connected: false, loading: false, error: "" }); return; }
  if (notification.type === "resync") { publish({ ...state, connected: true, lifetime: state.lifetime + (notification.reason === "connection" ? 1 : 0) }); void refresh(); return; }
  if (notification.event.method === "runtime.applied" || notification.event.method === "memory.provider.updated") { ticket++; publish({ ...state, provider: null, lifetime: state.lifetime + 1 }); void refresh(); }
 });
 return { getSnapshot: () => state, subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }, refresh, dispose() { off(); ticket++; publish({ ...state, provider: null, connected: false, lifetime: state.lifetime + 1 }); } };
}
