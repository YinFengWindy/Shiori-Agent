import { errorMessage } from "@yinfengwindy/shiori-sdk";
import { isUncertainClientError } from "../api/clientApi";
import type { ClientRequestMap } from "../api/requests.generated";
import type { ClientHostConfirmation, ClientHostOutcome, ClientHostStatus, ClientInstanceInfo } from "../api/responses.generated";
import type { ClientApplicationServices } from "../application/ClientApplication";

/** Only the generated destructive actions may enter the shared confirmation. */
export type HostAction = ClientRequestMap["instance.host.prepare"]["action"];
type HostPreparation = { request: ClientRequestMap["instance.host.prepare"]; confirmation: ClientHostConfirmation; approved: boolean };
type HostAttempt = {
  id: string; action: HostAction | "update.check"; hostEpoch: string; pending: boolean;
  outcome: ClientHostOutcome["outcome"] | null;
};

/** Keep immutable original actions independently of the page displaying their confirmation. */
export function createHostActionsController(services: ClientApplicationServices, current: () => {
  connected: boolean; info: ClientInstanceInfo | null;
}, acceptStatus: (status: ClientHostStatus) => void, refresh: () => Promise<boolean>) {
  let state = { preparing: false, preparation: null as HostPreparation | null,
    operation: null as HostAttempt | null, error: "", notice: "" };
  let life = 0, read = 0;
  const listeners = new Set<() => void>();
  function publish(next: typeof state) { state = next; listeners.forEach(listener => listener()); }
  function target() {
    const { info, connected } = current();
    if (!connected || !info?.host?.available) throw new Error("Windows Shiori 当前不可用");
    return { info, host: info.host };
  }
  function settle(operation: HostAttempt, result: ClientHostOutcome) {
    if (result.operation_id !== operation.id) throw new Error("Windows 操作结果不匹配");
    publish({ ...state, preparation: null, operation: { ...operation, pending: false, outcome: result.outcome },
      error: result.outcome === "rejected" ? "Windows 操作未执行，请刷新状态后重新确认"
        : result.outcome === "unknown" ? "Windows 操作结果未知，未自动重新执行" : "",
      notice: result.outcome === "accepted" ? "Windows Shiori 已接受操作"
        : result.outcome === "handed_off" ? "Windows Shiori 已接手操作" : "" });
  }
  function blocked() {
    const hostEpoch = current().info?.host?.host_epoch;
    return state.preparing || state.operation?.pending
      || state.operation?.outcome === "unknown" && (!hostEpoch || hostEpoch === state.operation.hostEpoch);
  }
  return {
    getSnapshot: () => state,
    canStart: () => !blocked(),
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    invalidate(clear: boolean) {
      life++; read++;
      publish({ ...state, preparing: false, preparation: null, error: "", notice: "",
        operation: clear ? null : state.operation?.pending
          ? { ...state.operation, pending: false, outcome: "unknown" } : state.operation });
    },
    async prepare(action: HostAction, expectedVersion?: string) {
      if (blocked()) return false;
      const ticket = life, version = ++read;
      publish({ ...state, preparing: true, preparation: null, error: "", notice: "" });
      try {
        const { info, host } = target();
        if (!host.capabilities.includes(action)) throw new Error("Windows Shiori 不支持此操作");
        if (action === "update.install" && !expectedVersion) throw new Error("需要明确待安装的更新版本");
        const request: ClientRequestMap["instance.host.prepare"] = {
          operation_id: crypto.randomUUID(), expected_epoch: info.epoch,
          host_ref: host.host_ref, expected_host_epoch: host.host_epoch,
          action, ...(action === "update.install" ? { expected_version: expectedVersion } : {}),
        };
        const confirmation = await services.request("instance.host.prepare", request);
        if (ticket !== life || version !== read) return false;
        const latest = target();
        if (latest.info.epoch !== info.epoch || latest.host.host_ref !== host.host_ref
          || latest.host.host_epoch !== host.host_epoch) throw new Error("Windows Shiori 已变化，请重新确认");
        publish({ ...state, preparing: false, preparation: { request, confirmation, approved: false } });
        return true;
      } catch (error) {
        if (ticket === life && version === read) publish({ ...state, preparing: false, error: errorMessage(error) });
        return false;
      }
    },
    approve(approved: boolean) {
      if (state.preparation && !state.operation?.pending) publish({ ...state, preparation: { ...state.preparation, approved } });
    },
    dismiss() {
      if (state.operation?.pending) return;
      read++;
      publish({ ...state, preparing: false, preparation: null });
    },
    async confirm() {
      const prepared = state.preparation;
      if (!prepared?.approved || blocked()) return false;
      const ticket = life;
      let attempt: HostAttempt | null = null;
      try {
        const { info, host } = target(), request = prepared.request;
        if (info.epoch !== request.expected_epoch || host.host_epoch !== request.expected_host_epoch
          || host.host_ref !== request.host_ref) throw new Error("Windows Shiori 已变化，请重新确认");
        const operation: HostAttempt = { id: request.operation_id, action: request.action,
          hostEpoch: request.expected_host_epoch, pending: true, outcome: null };
        attempt = operation;
        // Preserve these ORIGINAL confirmation and target fields for the request.
        // A refreshed execution summary never rewrites an accepted fingerprint.
        const payload: ClientRequestMap["instance.host.backend.restart"] = {
          operation_id: request.operation_id, expected_epoch: request.expected_epoch,
          host_ref: request.host_ref, expected_host_epoch: request.expected_host_epoch,
          confirmation_ref: prepared.confirmation.confirmation_ref,
          activity_revision: prepared.confirmation.activity_revision, approval: "current_and_handoff",
        };
        publish({ ...state, operation, error: "", notice: "" });
        let result: ClientHostOutcome;
        if (request.action === "update.install") {
          if (!request.expected_version) throw new Error("待安装版本已失效");
          result = await services.request("instance.host.update.install", { ...payload, expected_version: request.expected_version });
        } else if (request.action === "application.relaunch") {
          result = await services.request("instance.host.application.relaunch", payload);
        } else result = await services.request("instance.host.backend.restart", payload);
        if (ticket !== life || state.operation?.id !== operation.id) return false;
        settle(operation, result);
        return result.outcome === "accepted" || result.outcome === "handed_off";
      } catch (error) {
        if (ticket === life) publish({ ...state, operation: attempt ? { ...attempt, pending: false,
          outcome: isUncertainClientError(error) ? "unknown" : "rejected" } : state.operation, error: errorMessage(error) });
        return false;
      }
    },
    async checkUpdates() {
      if (blocked() || state.preparation) return false;
      const ticket = life;
      let attempt: HostAttempt | null = null;
      try {
        const { info, host } = target();
        if (!host.capabilities.includes("update.check")) throw new Error("Windows Shiori 不支持更新检查");
        const operation: HostAttempt = { id: crypto.randomUUID(), action: "update.check", hostEpoch: host.host_epoch, pending: true, outcome: null };
        attempt = operation;
        publish({ ...state, operation, error: "", notice: "" });
        const status = await services.request("instance.host.update.check", {
          operation_id: operation.id, expected_epoch: info.epoch, host_ref: host.host_ref, expected_host_epoch: host.host_epoch,
        });
        if (ticket !== life || state.operation?.id !== operation.id) return false;
        if (status.host_epoch !== host.host_epoch || status.host_ref !== host.host_ref) throw new Error("更新检查结果不匹配");
        acceptStatus(status);
        publish({ ...state, operation: { ...operation, pending: false, outcome: "accepted" } });
        return true;
      } catch (error) {
        if (ticket === life) publish({ ...state, operation: attempt ? { ...attempt, pending: false,
          outcome: isUncertainClientError(error) ? "unknown" : "rejected" } : state.operation, error: errorMessage(error) });
        return false;
      }
    },
    async recover() {
      const operation = state.operation;
      if (!operation || operation.pending || operation.outcome !== "unknown") return false;
      const ticket = life;
      try {
        const { host } = target();
        if (host.host_epoch !== operation.hostEpoch) throw new Error("Windows Shiori 已重新启动，原操作结果不可查询；未重新执行");
        publish({ ...state, operation: { ...operation, pending: true }, error: "" });
        const result = await services.request("instance.host.operation", {
          host_ref: host.host_ref, expected_host_epoch: operation.hostEpoch, operation_id: operation.id,
        });
        if (ticket !== life || state.operation?.id !== operation.id) return false;
        settle(operation, result);
        if (result.outcome === "accepted" || result.outcome === "handed_off") await refresh();
        return result.outcome !== "unknown";
      } catch (error) {
        if (ticket === life) publish({ ...state, operation: { ...operation, pending: false }, error: errorMessage(error) });
        return false;
      }
    },
    dispose() { life++; read++; listeners.clear(); },
  };
}

export type HostActionsController = ReturnType<typeof createHostActionsController>;
