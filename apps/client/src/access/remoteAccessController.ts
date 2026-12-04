import { errorMessage } from "@yinfengwindy/shiori-sdk";
import { isUncertainClientError } from "../api/clientApi";
import type { RemoteConfigurationPatch } from "../api/requests.generated";
import type { ClientDevice, ClientRemoteApplied, ClientRemoteCheck, ClientRemotePairing, ClientRemoteStatus } from "../api/responses.generated";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ActiveClientEditor, ClientEditorIdentity, ClientEditorSource } from "../navigation/clientLeaveGuard";
import { mergeRemoteAccessDraft, remoteAccessDirty, remoteAccessDraft, remoteAccessPatch, type RemoteAccessDraft } from "./remoteAccessDraft";

type AccessIntent = { kind: "configure"; patch: RemoteConfigurationPatch; submitted: RemoteAccessDraft }
  | { kind: "revoke"; device: ClientDevice };
type AccessOperation = {
  id: string; epoch: string; intent: AccessIntent; pending: boolean; unknown: boolean;
  applied: ClientRemoteApplied | null; discarded: boolean;
};
type AccessConfirmation = { intent: AccessIntent; epoch: string; revision: string };

/** Root-owned listener draft and accepted actions; pairing secrets stay page-visible only. */
export function createRemoteAccessController(services: ClientApplicationServices) {
  let state = {
    connected: false, visible: false, status: null as ClientRemoteStatus | null,
    draft: null as RemoteAccessDraft | null, loading: false, needsReadback: false, error: "", notice: "",
    operation: null as AccessOperation | null, confirmation: null as AccessConfirmation | null,
    pairing: null as ClientRemotePairing | null, pairingPending: false, pairingError: "",
    check: null as ClientRemoteCheck | null, checking: false,
  };
  let scope = services.sessions.getSnapshot().scope, life = 0, read = 0, secretRead = 0, checkRead = 0, serial = 0;
  let identity: ClientEditorIdentity = { key: "remote-access", lifetime: ++serial };
  let submittedDraft: RemoteAccessDraft | null = null;
  let pairingEvent: { id: string; status: string; revision: number } | null = null;
  let pairingRevision = 0;
  let editorSnapshot: readonly ActiveClientEditor[] = [];
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  function publish(next: typeof state) {
    state = next;
    editorSnapshot = state.status ? [{
      identity, label: "连接设置", dirty: remoteAccessDirty(state.status, state.draft),
      pending: Boolean(state.operation?.pending),
      unknown: Boolean(state.operation?.unknown && !state.operation.discarded),
      discard() {
        if (state.operation?.pending) throw new Error("连接设置正在提交");
        publish({ ...state, draft: state.needsReadback ? null : state.status ? remoteAccessDraft(state.status) : null,
          operation: state.operation ? { ...state.operation, discarded: true } : null,
          confirmation: null, error: "" });
      },
    }] : [];
    listeners.forEach(listener => listener());
  }
  const editorSource: ClientEditorSource = { getSnapshot: () => editorSnapshot, subscribe };
  function clearPairing() {
    secretRead++;
    publish({ ...state, pairing: null, pairingPending: false, pairingError: "" });
  }
  function invalidateReads() {
    read++;
    checkRead++;
    clearPairing();
    publish({ ...state, loading: false, check: null, checking: false });
  }
  function retire(clear: boolean) {
    life++;
    invalidateReads();
    if (clear) {
      submittedDraft = null;
      pairingEvent = null;
      identity = { key: "remote-access", lifetime: ++serial };
    }
    publish({ ...state, status: clear ? null : state.status, draft: clear ? null : state.draft,
      needsReadback: clear ? false : state.needsReadback,
      confirmation: null, error: "", notice: "",
      operation: clear ? null : state.operation?.pending
        ? { ...state.operation, pending: false, unknown: true } : state.operation });
  }
  function accept(status: ClientRemoteStatus) {
    const previous = state.status;
    if (previous && previous.revision !== status.revision) {
      checkRead++;
      publish({ ...state, check: null, checking: false });
    }
    if (previous && previous.epoch !== status.epoch) {
      retire(false);
      submittedDraft = null;
      identity = { key: "remote-access", lifetime: ++serial };
      publish({ ...state, draft: remoteAccessDraft(status), confirmation: null });
    }
    const baseline = submittedDraft ?? (previous ? remoteAccessDraft(previous) : null);
    const draft = state.draft && baseline
      ? mergeRemoteAccessDraft(state.draft, baseline, remoteAccessDraft(status)) : remoteAccessDraft(status);
    submittedDraft = null;
    const invalidPairing = !status.enabled || status.listener_state !== "listening"
      || Boolean(previous && (previous.public_origin !== status.public_origin
        || status.devices.some(device => !previous.devices.some(old => old.id === device.id))));
    if (invalidPairing) clearPairing();
    publish({ ...state, status, draft, error: "", loading: false, needsReadback: false });
  }
  async function refresh() {
    if (!state.connected) return false;
    const ticket = life, version = ++read;
    publish({ ...state, loading: true, error: "" });
    try {
      const status = await services.request("remote.status", {});
      if (ticket !== life || version !== read) return false;
      accept(status);
      return true;
    } catch (error) {
      if (ticket === life && version === read) publish({ ...state, error: errorMessage(error), loading: false });
      return false;
    }
  }
  function settle(operation: AccessOperation, result: ClientRemoteApplied) {
    if (result.operation_id !== operation.id || result.epoch !== operation.epoch) throw new Error("连接操作结果不匹配");
    read++;
    if (operation.intent.kind === "configure") submittedDraft = operation.intent.submitted;
    publish({ ...state, operation: { ...operation, pending: false, unknown: false, applied: result }, needsReadback: true,
      confirmation: null, error: "", notice: result.error ? "配置已保存，接入监听异常" : "已保存" });
  }
  async function execute(confirmation: AccessConfirmation) {
    const status = state.status;
    if (!state.connected || !status || state.operation?.pending || state.operation?.unknown || state.needsReadback) return false;
    if (status.epoch !== confirmation.epoch || status.revision !== confirmation.revision) {
      publish({ ...state, confirmation: null, error: "连接状态已变化，请重新确认" });
      return false;
    }
    const operation: AccessOperation = {
      id: crypto.randomUUID(), epoch: status.epoch, intent: confirmation.intent,
      pending: true, unknown: false, applied: null, discarded: false,
    };
    const ticket = life;
    clearPairing();
    checkRead++;
    publish({ ...state, operation, check: null, checking: false, error: "", notice: "",
      draft: state.draft && operation.intent.kind === "configure" && operation.intent.patch.enabled !== undefined
        ? { ...state.draft, enabled: operation.intent.patch.enabled } : state.draft });
    try {
      const result = operation.intent.kind === "configure"
        ? await services.request("remote.configure", {
          operation_id: operation.id, expected_epoch: operation.epoch,
          expected_revision: confirmation.revision, patch: operation.intent.patch,
        })
        : await services.request("remote.devices.revoke", {
          operation_id: operation.id, expected_epoch: operation.epoch, device_id: operation.intent.device.id,
        });
      if (ticket !== life || state.operation?.id !== operation.id) return false;
      settle(operation, result);
      await refresh();
      return true;
    } catch (error) {
      if (ticket === life && state.operation?.id === operation.id) {
        const unknown = isUncertainClientError(error);
        publish({ ...state, operation: { ...operation, pending: false, unknown },
          error: unknown ? "操作结果待确认，未自动重试。恢复连接后可查询原操作。" : errorMessage(error) });
      }
      return false;
    }
  }
  const offScope = services.sessions.subscribe(() => {
    const next = services.sessions.getSnapshot().scope;
    if (scope === next) return;
    scope = next;
    retire(true);
    if (state.connected) void refresh();
  });
  const offEvents = services.subscribeEvents(notification => {
    if (notification.type === "revoked") {
      publish({ ...state, connected: false });
      retire(true);
    } else if (notification.type === "disconnected") {
      publish({ ...state, connected: false });
      retire(false);
    } else if (notification.type === "resync") {
      publish({ ...state, connected: true });
      if (notification.reason === "connection") retire(false); else invalidateReads();
      void refresh();
    } else if (notification.event.method === "remote.updated") {
      const event = notification.event.payload;
      if (event.reason === "configuration") { clearPairing(); checkRead++; publish({ ...state, check: null, checking: false }); }
      void refresh();
    } else if (notification.event.method === "remote.pairing.updated") {
      // Own creation events may arrive before their reply. Match the latest
      // admitted ticket identity before showing the returning secret.
      const event = notification.event.payload;
      pairingEvent = { id: event.pairing_id, status: event.status, revision: ++pairingRevision };
      if (state.pairing && (event.pairing_id !== state.pairing.pairing_id || event.status !== "created")) clearPairing();
    }
  });
  async function save() {
    if (!state.status || !state.draft || state.operation?.pending || state.operation?.unknown || state.needsReadback) return false;
    try {
      const patch = remoteAccessPatch(state.status, state.draft);
      if (!Object.keys(patch).length) return true;
      const confirmation: AccessConfirmation = { epoch: state.status.epoch, revision: state.status.revision,
        intent: { kind: "configure", patch, submitted: { ...state.draft } } };
      if (patch.enabled === false || patch.public_origin !== undefined) {
        publish({ ...state, confirmation, error: "" });
        return false;
      }
      return execute(confirmation);
    } catch (error) { publish({ ...state, error: errorMessage(error) }); return false; }
  }
  return {
    getSnapshot: () => state, subscribe, editorSource, refresh, clearPairing, save,
    retainedEditors: () => [identity],
    connect(ready: boolean) {
      if (ready === state.connected) return;
      publish({ ...state, connected: ready });
      if (ready) void refresh(); else retire(false);
    },
    setVisible(visible: boolean) {
      if (visible === state.visible) return;
      publish({ ...state, visible });
      if (!visible) clearPairing(); else if (state.connected) void refresh();
    },
    updateDraft(patch: Partial<RemoteAccessDraft>) {
      if (state.draft) publish({ ...state, draft: { ...state.draft, ...patch }, notice: "" });
    },
    restore() {
      if (!state.operation?.pending && state.status) publish({ ...state, draft: remoteAccessDraft(state.status), error: "" });
    },
    async setEnabled(enabled: boolean) {
      const status = state.status;
      if (!status || !state.draft || state.operation?.pending || state.operation?.unknown || state.needsReadback) return false;
      if (enabled) { publish({ ...state, draft: { ...state.draft, enabled } }); return save(); }
      if (!status.enabled) return true;
      publish({ ...state, confirmation: { epoch: status.epoch, revision: status.revision,
        intent: { kind: "configure", patch: { enabled: false }, submitted: { ...remoteAccessDraft(status), enabled: false } } }, error: "" });
      return false;
    },
    requestRevoke(device: ClientDevice) {
      if (!state.status?.devices.some(item => item.id === device.id)) return;
      publish({ ...state, confirmation: { epoch: state.status.epoch, revision: state.status.revision,
        intent: { kind: "revoke", device } }, error: "" });
    },
    confirm() { return state.confirmation ? execute(state.confirmation) : Promise.resolve(false); },
    dismissConfirmation() { if (!state.operation?.pending) publish({ ...state, confirmation: null }); },
    async recover() {
      const operation = state.operation;
      if (!operation?.unknown || !state.connected || operation.pending) return false;
      const ticket = life;
      publish({ ...state, operation: { ...operation, pending: true }, error: "" });
      try {
        const result = await services.request("remote.operation", { operation_id: operation.id, expected_epoch: operation.epoch });
        if (ticket !== life || state.operation?.id !== operation.id) return false;
        if (!result.found || !result.result) {
          publish({ ...state, operation: { ...operation, pending: false }, error: "原操作结果仍未知；未重新执行" });
          return false;
        }
        settle(operation, result.result);
        await refresh();
        return true;
      } catch (error) {
        if (ticket === life) publish({ ...state, operation: { ...operation, pending: false }, error: errorMessage(error) });
        return false;
      }
    },
    async createPairing() {
      const status = state.status;
      if (!state.visible || !state.connected || !status || status.listener_state !== "listening"
        || state.pairingPending || state.operation?.pending || state.operation?.unknown || state.needsReadback || remoteAccessDirty(status, state.draft)) return false;
      clearPairing();
      const ticket = life, version = secretRead, eventRevision = pairingRevision;
      publish({ ...state, pairingPending: true, pairingError: "" });
      try {
        const pairing = await services.request("remote.pairing.create", { operation_id: crypto.randomUUID(), expected_epoch: status.epoch });
        if (ticket !== life || version !== secretRead || !state.visible) return false;
        if (pairingEvent && pairingEvent.revision > eventRevision
          && (pairingEvent.id !== pairing.pairing_id || pairingEvent.status !== "created")) throw new Error("配对二维码已失效，请重新生成");
        if (!Number.isFinite(Date.parse(pairing.expires_at)) || Date.parse(pairing.expires_at) <= Date.now()) throw new Error("配对二维码已过期，请重新生成");
        publish({ ...state, pairing, pairingPending: false });
        return true;
      } catch (error) {
        if (ticket === life && version === secretRead) publish({ ...state, pairingPending: false, pairingError: errorMessage(error) });
        return false;
      }
    },
    expirePairing(now: number) { if (state.pairing && Date.parse(state.pairing.expires_at) <= now) clearPairing(); },
    async checkConnection() {
      const status = state.status;
      if (!state.connected || !status || state.checking || remoteAccessDirty(status, state.draft)) return;
      const ticket = life, version = ++checkRead, attempt = crypto.randomUUID();
      publish({ ...state, checking: true, check: null, error: "" });
      try {
        const check = await services.request("remote.check", { expected_epoch: status.epoch, expected_revision: status.revision, attempt_id: attempt });
        if (ticket !== life || version !== checkRead || state.status?.revision !== status.revision) return;
        if (check.epoch !== status.epoch || check.revision !== status.revision || check.attempt_id !== attempt) throw new Error("连接检查结果已失效");
        publish({ ...state, check, checking: false });
      } catch (error) {
        if (ticket === life && version === checkRead) publish({ ...state, checking: false, error: errorMessage(error) });
      }
    },
    dispose() { offEvents(); offScope(); retire(true); listeners.clear(); },
  };
}

export type RemoteAccessController = ReturnType<typeof createRemoteAccessController>;
