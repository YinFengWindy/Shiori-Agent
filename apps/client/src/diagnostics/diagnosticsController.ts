import { errorMessage } from "@yinfengwindy/shiori-sdk";
import { isUncertainClientError } from "../api/clientApi";
import type { ClientRequestMap } from "../api/requests.generated";
import type { ClientDiagnosticExport, ClientResourceSaveResult } from "../api/responses.generated";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { InstanceController } from "../instance/instanceController";
import type { ClientHost } from "../platform/ClientHost";

/** One immutable report and original collection; saving always targets this device. */
export function createDiagnosticsController(services: ClientApplicationServices, host: ClientHost, instance: InstanceController) {
  let state = { report: null as ClientDiagnosticExport | null, collecting: false, saving: false, releasing: false,
    operation: null as ClientRequestMap["diagnostics.export"] | null, unknown: false,
    saveResult: null as ClientResourceSaveResult | null, error: "" };
  let scope = services.sessions.getSnapshot().scope, authLife = 0, collectionRead = 0, disposed = false;
  const listeners = new Set<() => void>();
  function publish(next: typeof state) { state = next; listeners.forEach(listener => listener()); }
  function currentEpoch() {
    const current = instance.getSnapshot();
    if (!current.connected || !current.info) throw new Error("后端尚未连接");
    return current.info.epoch;
  }
  async function release() {
    const report = state.report;
    if (!report) return true;
    if (state.saving || state.collecting || state.releasing) return false;
    const lifetime = authLife;
    publish({ ...state, releasing: true, error: "" });
    try {
      if (currentEpoch() !== report.epoch) throw new Error("原后端报告已失效");
      await services.request("diagnostics.release", { export_id: report.export_id, expected_epoch: report.epoch });
      if (lifetime !== authLife) return false;
      publish({ ...state, report: null, operation: null, releasing: false, unknown: false, saveResult: null });
      return true;
    } catch (error) {
      if (lifetime === authLife) publish({ ...state, releasing: false, error: errorMessage(error) });
      return false;
    }
  }
  async function requestReport(operation: ClientRequestMap["diagnostics.export"], recovering = false) {
    const lifetime = authLife, version = ++collectionRead;
    publish({ ...state, operation, collecting: true, error: "", saveResult: null });
    try {
      if (currentEpoch() !== operation.expected_epoch) throw new Error("原报告属于已失效的后端，未重新收集");
      let report: ClientDiagnosticExport;
      if (recovering) {
        const receipt = await services.request("diagnostics.operation", { operation_id: operation.operation_id, expected_epoch: operation.expected_epoch });
        if (lifetime !== authLife || version !== collectionRead) return false;
        if (receipt.operation_id !== operation.operation_id || receipt.epoch !== operation.expected_epoch) throw new Error("诊断查询结果不匹配");
        if (!receipt.found || !receipt.result) {
          publish({ ...state, collecting: false, unknown: true, error: "原报告仍待确认；未重新收集" });
          return false;
        }
        report = receipt.result;
      } else report = await services.request("diagnostics.export", operation);
      if (lifetime !== authLife || version !== collectionRead) {
        if (disposed && lifetime === authLife && scope === services.sessions.getSnapshot().scope && instance.getSnapshot().connected
          && instance.getSnapshot().info?.epoch === report.epoch) {
          await services.request("diagnostics.release", { export_id: report.export_id, expected_epoch: report.epoch });
        }
        return false;
      }
      if (report.epoch !== operation.expected_epoch || report.resource.kind !== "file") throw new Error("诊断报告身份不匹配");
      services.resources.register(report.resource);
      publish({ ...state, report, collecting: false, unknown: false });
      return true;
    } catch (error) {
      if (lifetime === authLife && version === collectionRead) publish({ ...state, collecting: false,
        unknown: state.unknown || isUncertainClientError(error), error: errorMessage(error) });
      else if (disposed && lifetime === authLife && scope === services.sessions.getSnapshot().scope) host.reportError(errorMessage(error));
      return false;
    }
  }
  function revoke() {
    authLife++; collectionRead++;
    publish({ report: null, collecting: false, saving: false, releasing: false, operation: null, unknown: false, saveResult: null, error: "" });
  }
  const offScope = services.sessions.subscribe(() => {
    const next = services.sessions.getSnapshot().scope;
    if (next !== scope) { scope = next; revoke(); }
  });
  const offEvents = services.subscribeEvents(notification => {
    if (notification.type === "revoked") revoke();
    else if (notification.type === "disconnected" || notification.type === "resync" && notification.reason === "connection") {
      collectionRead++;
      if (state.collecting) publish({ ...state, collecting: false, unknown: true, error: "报告收集结果待确认" });
    }
  });
  return {
    getSnapshot: () => state,
    canCollect() {
      const current = instance.getSnapshot();
      return current.connected && Boolean(current.info) && !disposed && !state.collecting && !state.saving && !state.releasing
        && (!state.unknown || current.info?.epoch !== state.operation?.expected_epoch);
    },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    release,
    async collect(includeHost = true) {
      if (state.collecting || state.saving || state.releasing || disposed) return false;
      let epoch: string;
      try { epoch = currentEpoch(); }
      catch (error) { publish({ ...state, error: errorMessage(error) }); return false; }
      if (state.unknown && state.operation?.expected_epoch === epoch) return false;
      if (state.report?.epoch === epoch && !await release()) return false;
      publish({ ...state, report: null, unknown: false });
      return requestReport({ operation_id: crypto.randomUUID(), expected_epoch: epoch, include_host: includeHost });
    },
    /** Explicitly retire an unknown lookup before collecting a distinct new report. */
    collectNewAfterUnknown(operationId: string, includeHost = true) {
      if (!state.unknown || state.operation?.operation_id !== operationId || state.collecting || state.saving || state.releasing || disposed) return Promise.resolve(false);
      let epoch: string;
      try { epoch = currentEpoch(); }
      catch (error) { publish({ ...state, error: errorMessage(error) }); return Promise.resolve(false); }
      // The old operation is still unknown. Its backend artifact, if any, keeps
      // the original TTL/quota lifetime; this explicit action is not a replay.
      publish({ ...state, report: null, operation: null, unknown: false });
      return requestReport({ operation_id: crypto.randomUUID(), expected_epoch: epoch, include_host: includeHost });
    },
    recover() {
      if (!state.unknown || !state.operation || state.collecting || state.saving || disposed) return Promise.resolve(false);
      return requestReport(state.operation, true);
    },
    async save() {
      const report = state.report;
      if (!report || state.saving || state.releasing || disposed) return false;
      const lifetime = authLife;
      publish({ ...state, saving: true, error: "", saveResult: null });
      try {
        if (currentEpoch() !== report.epoch) throw new Error("原后端报告已失效，请重新收集");
        if (!Number.isFinite(Date.parse(report.expires_at)) || Date.parse(report.expires_at) <= Date.now()) throw new Error("诊断报告已过期，请重新收集");
        const result = await host.saveResource(report.resource.id);
        if (lifetime !== authLife || scope !== services.sessions.getSnapshot().scope) return false;
        publish({ ...state, saving: false, saveResult: result });
        if (disposed) await release();
        return result.status !== "cancelled";
      } catch (error) {
        if (lifetime === authLife) publish({ ...state, saving: false, error: errorMessage(error) });
        if (disposed && lifetime === authLife) await release();
        return false;
      }
    },
    dispose() {
      disposed = true;
      offEvents(); offScope(); collectionRead++;
      if (!state.saving && !state.collecting) void release();
      listeners.clear();
    },
  };
}

export type DiagnosticsController = ReturnType<typeof createDiagnosticsController>;
