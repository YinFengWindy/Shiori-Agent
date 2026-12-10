import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientHostStatus, ClientInstanceInfo } from "../api/responses.generated";
import type { ClientApplicationServices } from "../application/ClientApplication";
import { createHostActionsController } from "./hostActionsController";

/** Read actual backend/main identities; actions remain owned above navigable pages. */
export function createInstanceController(services: ClientApplicationServices) {
  let state = { connected: false, info: null as ClientInstanceInfo | null, host: null as ClientHostStatus | null,
    loading: false, hostLoading: false, error: "", hostError: "" };
  let scope = services.sessions.getSnapshot().scope, life = 0, read = 0, hostRead = 0;
  const listeners = new Set<() => void>();
  function publish(next: typeof state) { state = next; listeners.forEach(listener => listener()); }
  function acceptHost(host: ClientHostStatus) {
    const expected = state.info?.host;
    if (!expected || host.host_epoch !== expected.host_epoch || host.host_ref !== expected.host_ref) throw new Error("Windows 状态身份不匹配");
    if (host.update && host.update.host_epoch !== host.host_epoch) throw new Error("Windows 更新状态身份不匹配");
    // An older revision still completes the read. Keep the newer snapshot actionable.
    const older = host.update && state.host?.host_epoch === host.host_epoch && state.host.update
      && state.host.update.revision > host.update.revision;
    publish({ ...state, host: older ? state.host : host, hostLoading: false, hostError: "" });
  }
  async function refreshHost() {
    const target = state.info?.host;
    if (!state.connected || !target?.available) return false;
    const ticket = life, version = ++hostRead;
    publish({ ...state, hostLoading: true });
    try {
      const host = await services.request("instance.host.status", { host_ref: target.host_ref, expected_host_epoch: target.host_epoch });
      if (ticket !== life || version !== hostRead) return false;
      acceptHost(host);
      return true;
    } catch (error) {
      if (ticket === life && version === hostRead) publish({ ...state, hostLoading: false, hostError: errorMessage(error) });
      return false;
    }
  }
  async function refresh() {
    if (!state.connected) return false;
    const ticket = life, version = ++read;
    publish({ ...state, loading: true, error: "" });
    try {
      const info = await services.request("instance.info", {});
      if (ticket !== life || version !== read) return false;
      const changed = Boolean(state.info && (state.info.epoch !== info.epoch
        || state.info.host?.host_epoch !== info.host?.host_epoch || state.info.host?.host_ref !== info.host?.host_ref));
      if (changed) { hostRead++; actions.invalidate(false); }
      publish({ ...state, info, loading: false, host: changed || !info.host?.available ? null : state.host });
      if (info.host?.available) await refreshHost();
      return true;
    } catch (error) {
      if (ticket === life && version === read) publish({ ...state, loading: false, error: errorMessage(error) });
      return false;
    }
  }
  const actions = createHostActionsController(services, () => state, acceptHost, refresh);
  function retire(clear: boolean) {
    life++; read++; hostRead++;
    actions.invalidate(clear);
    publish({ ...state, loading: false, hostLoading: false, info: clear ? null : state.info,
      host: null, error: "", hostError: "" });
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
      if (notification.reason === "connection") retire(false);
      else {
        read++; hostRead++;
        // The invalidated host request can no longer clear its own loading state.
        publish({ ...state, hostLoading: false });
      }
      void refresh();
    } else if (notification.event.method === "instance.host.updated") {
      const event = notification.event.payload;
      if (event.host_epoch !== state.info?.host?.host_epoch || event.host_ref !== state.info.host.host_ref) void refresh();
      else if (!state.host?.update || event.revision > state.host.update.revision) void refreshHost();
    } else if (notification.event.method === "runtime.applied") void refresh();
  });
  return {
    getSnapshot: () => state, actions, refresh, refreshHost,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect(ready: boolean) {
      if (ready === state.connected) return;
      publish({ ...state, connected: ready });
      if (ready) void refresh(); else retire(false);
    },
    dispose() { offEvents(); offScope(); retire(true); actions.dispose(); listeners.clear(); },
  };
}

export type InstanceController = ReturnType<typeof createInstanceController>;
