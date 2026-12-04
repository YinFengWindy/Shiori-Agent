import { errorMessage } from "@yinfengwindy/shiori-sdk";
import { isUncertainClientError } from "../api/clientApi";
import type { ClientPluginApplied, ClientPluginCatalogEntry } from "../api/responses.generated";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { PluginCatalogController } from "./pluginCatalogController";

/** Exact public references from one real native/public record, never a plugin-ID join. */
export type PluginTrustTarget = { candidateRef: string; trustRef: string };
type TrustSelection = { target: PluginTrustTarget; enable: boolean; operationId: string;
  entry: ClientPluginCatalogEntry | null; stale: boolean };
type TrustOperation = { id: string; epoch: string; target: PluginTrustTarget; enable: boolean;
  pending: boolean; unknown: boolean; result: ClientPluginApplied | null; error: string };
const sameTarget = (left: PluginTrustTarget, right: PluginTrustTarget) => left.candidateRef === right.candidateRef && left.trustRef === right.trustRef;

/** Shared confirmation state; Windows supplies its existing queue's original operation ID. */
export function createPluginTrustController(services: ClientApplicationServices, catalog: PluginCatalogController) {
  let state = { selection: null as TrustSelection | null, operation: null as TrustOperation | null, error: "", notice: "" };
  let scope = services.sessions.getSnapshot().scope, life = 0;
  const operations: TrustOperation[] = [];
  const listeners = new Set<() => void>();
  function publish(next: typeof state) { state = next; listeners.forEach(listener => listener()); }
  function retain(operation: TrustOperation) {
    const index = operations.findIndex(item => item.epoch === operation.epoch && sameTarget(item.target, operation.target));
    if (index < 0) operations.push(operation); else operations[index] = operation;
    if (state.selection && sameTarget(state.selection.target, operation.target)) publish({ ...state, operation, error: operation.error });
  }
  function reconcile() {
    const selection = state.selection, snapshot = catalog.getSnapshot();
    if (!selection || !snapshot.catalog) return;
    const actual = snapshot.catalog.plugins.find(entry => entry.candidate_ref === selection.target.candidateRef && entry.trust_ref === selection.target.trustRef);
    const operation = operations.find(item => item.epoch === snapshot.catalog?.epoch && sameTarget(item.target, selection.target)) ?? null;
    publish({ ...state, selection: { ...selection, entry: selection.entry ?? actual ?? null, stale: !actual }, operation });
  }
  function retire(clear: boolean) {
    life++;
    if (clear) operations.length = 0;
    else for (let index = 0; index < operations.length; index++) {
      const operation = operations[index];
      if (operation.pending) operations[index] = { ...operation, pending: false, unknown: true };
    }
    publish({ ...state, selection: clear ? null : state.selection, operation: clear ? null : state.operation?.pending
      ? { ...state.operation, pending: false, unknown: true } : state.operation, error: "", notice: "" });
  }
  async function settle(operation: TrustOperation, result: ClientPluginApplied) {
    if (result.operation_id !== operation.id || result.epoch !== operation.epoch) throw new Error("插件信任结果不匹配");
    retain({ ...operation, pending: false, unknown: false, result, error: "" });
    publish({ ...state, notice: result.activation === "failed" ? "信任已保存，插件未能启动"
      : result.restart_required ? "信任已保存，重启 Windows Shiori 后生效" : "信任已保存" });
    await catalog.refresh();
    return result;
  }
  const offCatalog = catalog.subscribe(reconcile);
  const offScope = services.sessions.subscribe(() => {
    const next = services.sessions.getSnapshot().scope;
    if (next !== scope) { scope = next; retire(true); }
  });
  const offEvents = services.subscribeEvents(notification => {
    if (notification.type === "revoked") retire(true);
    else if (notification.type === "disconnected" || notification.type === "resync" && notification.reason === "connection") retire(false);
  });
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    open(target: PluginTrustTarget, enable = false, operationId: string = crypto.randomUUID()) {
      if (state.operation?.pending) return;
      if (state.selection && sameTarget(state.selection.target, target) && state.selection.enable === enable) return;
      publish({ selection: { target: { ...target }, enable, operationId, entry: null, stale: false }, operation: null, error: "", notice: "" });
      reconcile();
      if (!catalog.getSnapshot().catalog) void catalog.refresh();
    },
    dismiss() { if (!state.operation?.pending) publish({ selection: null, operation: null, error: "", notice: "" }); },
    async confirm(): Promise<ClientPluginApplied | null> {
      const selection = state.selection, snapshot = catalog.getSnapshot();
      if (!selection?.entry || selection.stale || !snapshot.connected || !snapshot.catalog
        || state.operation?.pending || state.operation?.unknown || state.operation?.result) return null;
      const actual = snapshot.catalog.plugins.find(entry => entry.candidate_ref === selection.target.candidateRef && entry.trust_ref === selection.target.trustRef);
      if (!actual?.can_trust) { publish({ ...state, error: "插件内容或状态已变化，请重新确认" }); return null; }
      const operation: TrustOperation = { id: selection.operationId, epoch: snapshot.catalog.epoch,
        target: selection.target, enable: selection.enable, pending: true, unknown: false, result: null, error: "" };
      const ticket = life;
      retain(operation);
      try {
        const result = await services.request("plugins.trust.confirm", {
          operation_id: operation.id, expected_epoch: operation.epoch, expected_generation: snapshot.catalog.generation,
          candidate_ref: operation.target.candidateRef, trust_ref: operation.target.trustRef, enable: operation.enable,
        });
        if (ticket !== life) return null;
        const settled = await settle(operation, result);
        return ticket === life ? settled : null;
      } catch (error) {
        if (ticket === life) retain({ ...operation, pending: false, unknown: isUncertainClientError(error), error: errorMessage(error) });
        return null;
      }
    },
    async recover(): Promise<ClientPluginApplied | null> {
      const operation = state.operation;
      if (!operation?.unknown || operation.pending || !catalog.getSnapshot().connected) return null;
      const ticket = life;
      retain({ ...operation, pending: true, error: "" });
      try {
        const response = await services.request("plugins.operation", { operation_id: operation.id, expected_epoch: operation.epoch });
        if (ticket !== life) return null;
        if (!response.found || !response.result || !("generation" in response.result)) {
          retain({ ...operation, pending: false, error: "原信任操作结果仍未知；未重复确认" });
          return null;
        }
        const settled = await settle(operation, response.result);
        return ticket === life ? settled : null;
      } catch (error) {
        if (ticket === life) retain({ ...operation, pending: false, error: errorMessage(error) });
        return null;
      }
    },
    dispose() { offEvents(); offScope(); offCatalog(); retire(true); listeners.clear(); },
  };
}

export type PluginTrustController = ReturnType<typeof createPluginTrustController>;
