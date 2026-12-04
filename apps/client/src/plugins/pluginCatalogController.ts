import { errorMessage } from "@yinfengwindy/shiori-sdk";
import { isUncertainClientError } from "../api/clientApi";
import type { ClientPluginApplied, ClientPluginCatalog, ClientPluginCatalogEntry } from "../api/responses.generated";
import type { ClientApplicationServices } from "../application/ClientApplication";

type EnableOperation = { id: string; epoch: string; candidate: string; enabled: boolean;
  pending: boolean; unknown: boolean; result: ClientPluginApplied | null; error: string };

/** Safe catalog and exact-candidate toggles; private native bootstrap remains its own owner. */
export function createPluginCatalogController(services: ClientApplicationServices) {
  let state = { connected: false, catalog: null as ClientPluginCatalog | null, loading: false, error: "",
    operations: [] as EnableOperation[] };
  let scope = services.sessions.getSnapshot().scope, life = 0, read = 0;
  const listeners = new Set<() => void>();
  function publish(next: typeof state) { state = next; listeners.forEach(listener => listener()); }
  function updateOperation(operation: EnableOperation) {
    publish({ ...state, operations: [...state.operations.filter(item => item.epoch !== operation.epoch || item.candidate !== operation.candidate), operation] });
  }
  function operationFor(entry: ClientPluginCatalogEntry) {
    return state.operations.find(item => item.epoch === state.catalog?.epoch && item.candidate === entry.candidate_ref);
  }
  function retire(clear: boolean) {
    life++; read++;
    publish({ ...state, catalog: clear ? null : state.catalog, loading: false, error: "",
      operations: clear ? [] : state.operations.map(item => item.pending ? { ...item, pending: false, unknown: true } : item) });
  }
  async function refresh() {
    if (!state.connected) return false;
    const ticket = life, version = ++read;
    publish({ ...state, loading: true, error: "" });
    try {
      const catalog = await services.request("plugins.catalog", {});
      if (ticket !== life || version !== read) return false;
      if (state.catalog && state.catalog.epoch !== catalog.epoch) retire(false);
      publish({ ...state, catalog, loading: false, error: "" });
      return true;
    } catch (error) {
      if (ticket === life && version === read) publish({ ...state, loading: false, error: errorMessage(error) });
      return false;
    }
  }
  function settle(operation: EnableOperation, result: ClientPluginApplied) {
    if (result.operation_id !== operation.id || result.epoch !== operation.epoch) throw new Error("插件启停结果不匹配");
    read++;
    updateOperation({ ...operation, pending: false, unknown: false, result, error: "" });
  }
  const offScope = services.sessions.subscribe(() => {
    const next = services.sessions.getSnapshot().scope;
    if (next === scope) return;
    scope = next; retire(true);
    if (state.connected) void refresh();
  });
  const offEvents = services.subscribeEvents(notification => {
    if (notification.type === "revoked") { publish({ ...state, connected: false }); retire(true); }
    else if (notification.type === "disconnected") { publish({ ...state, connected: false }); retire(false); }
    else if (notification.type === "resync") {
      publish({ ...state, connected: true });
      if (notification.reason === "connection") retire(false); else read++;
      void refresh();
    } else if (notification.event.method === "plugins.catalog.updated" || notification.event.method === "runtime.applied") void refresh();
  });
  return {
    getSnapshot: () => state, refresh, operationFor,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect(ready: boolean) {
      if (ready === state.connected) return;
      publish({ ...state, connected: ready });
      if (ready) void refresh(); else retire(false);
    },
    findEntry(entryRef: string) { return state.catalog?.plugins.find(entry => entry.entry_ref === entryRef); },
    async setEnabled(entry: ClientPluginCatalogEntry, enabled: boolean): Promise<ClientPluginApplied | null> {
      const catalog = state.catalog, operation = operationFor(entry);
      if (!state.connected || !catalog || !entry.candidate_ref || operation?.pending || operation?.unknown) return null;
      const actual = catalog.plugins.find(item => item.candidate_ref === entry.candidate_ref && item.trust_ref === entry.trust_ref);
      if (!actual?.can_toggle) { publish({ ...state, error: "插件内容或状态已变化，请刷新后重新选择" }); return null; }
      const attempt: EnableOperation = { id: crypto.randomUUID(), epoch: catalog.epoch, candidate: entry.candidate_ref,
        enabled, pending: true, unknown: false, result: null, error: "" };
      const ticket = life;
      updateOperation(attempt);
      try {
        const result = await services.request("plugins.enable", {
          operation_id: attempt.id, expected_epoch: attempt.epoch, expected_generation: catalog.generation,
          candidate_ref: attempt.candidate, enabled,
        });
        if (ticket !== life) return null;
        settle(attempt, result);
        await refresh();
        return ticket === life ? result : null;
      } catch (error) {
        if (ticket === life) updateOperation({ ...attempt, pending: false, unknown: isUncertainClientError(error), error: errorMessage(error) });
        return null;
      }
    },
    async recover(entry: ClientPluginCatalogEntry): Promise<ClientPluginApplied | null> {
      const operation = operationFor(entry);
      if (!state.connected || !operation?.unknown || operation.pending) return null;
      const ticket = life;
      updateOperation({ ...operation, pending: true, error: "" });
      try {
        const response = await services.request("plugins.operation", { operation_id: operation.id, expected_epoch: operation.epoch });
        if (ticket !== life) return null;
        if (!response.found || !response.result || !("generation" in response.result)) {
          updateOperation({ ...operation, pending: false, error: "原插件操作结果仍未知；未重新执行" });
          return null;
        }
        settle(operation, response.result);
        await refresh();
        return ticket === life ? response.result : null;
      } catch (error) {
        if (ticket === life) updateOperation({ ...operation, pending: false, error: errorMessage(error) });
        return null;
      }
    },
    dispose() { offEvents(); offScope(); retire(true); listeners.clear(); },
  };
}

export type PluginCatalogController = ReturnType<typeof createPluginCatalogController>;
