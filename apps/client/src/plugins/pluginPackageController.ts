import { errorMessage } from "@yinfengwindy/shiori-sdk";
import { isUncertainClientError } from "../api/clientApi";
import type { ClientRequestMap, PackageByAttempt, PackageByPreview } from "../api/requests.generated";
import type { ClientPackageAccepted, ClientPackageCancelled, ClientPackagePreview, ClientPluginApplied, ClientPluginCatalogEntry, ClientPreparedAttachment } from "../api/responses.generated";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ActiveClientEditor, ClientEditorIdentity, ClientEditorSource } from "../navigation/clientLeaveGuard";
import type { ClientFileSelection, ClientHost } from "../platform/ClientHost";
import type { PluginCatalogController } from "./pluginCatalogController";

type PackageDraft = {
  identity: ClientEditorIdentity; epoch: string; candidate: ClientPluginCatalogEntry | null;
  attachment: ClientPreparedAttachment | null; attempt: string; preview: ClientPackagePreview | null;
  mayHavePreview: boolean; pending: boolean; unknown: boolean; error: string; operationId: string | null;
};
type UninstallDraft = { identity: ClientEditorIdentity; entry: ClientPluginCatalogEntry; epoch: string;
  generation: number; deleteData: boolean; operationId: string | null };
type PackageOperation = {
  id: string; epoch: string; kind: "confirm" | "cancel" | "uninstall"; candidate: string | null;
  previewId: string | null; deleteData?: boolean; pending: boolean; unknown: boolean;
  result: ClientPackageAccepted | ClientPackageCancelled | ClientPluginApplied | null; error: string;
};

/** Root package preparation and accepted receipts; backend journals own queued application. */
export function createPluginPackageController(services: ClientApplicationServices, host: ClientHost, catalog: PluginCatalogController) {
  let state = { draft: null as PackageDraft | null, uninstall: null as UninstallDraft | null,
    operations: [] as PackageOperation[], cleanupAttachments: [] as string[], error: "", notice: "" };
  let scope = services.sessions.getSnapshot().scope, life = 0, serial = 0, disposed = false, disposing = false;
  let preparing: AbortController | null = null;
  let releasedEditors: ClientEditorIdentity[] = [];
  let editorSnapshot: readonly ActiveClientEditor[] = [];
  const listeners = new Set<() => void>();
  const operation = (id: string | null) => state.operations.find(item => item.id === id);
  function publish(next: typeof state) {
    state = next;
    // The leave guard validates exact identity again after awaited discard. A
    // released preparation keeps its inert identity through that route commit.
    editorSnapshot = releasedEditors.map(identity => ({ identity, label: "已释放的插件准备",
      dirty: false, pending: false, unknown: false, discard() {} }));
    if (state.draft) {
      const draft = state.draft;
      editorSnapshot = [...editorSnapshot, { identity: draft.identity, label: "插件安装包", dirty: true,
        pending: draft.pending, unknown: draft.unknown,
        async discard() {
          const current = state.draft;
          if (current?.identity !== draft.identity) throw new Error("安装包准备已变化");
          if (current.unknown || operation(current.operationId)?.unknown) {
            if (!await closeUnknownPreparation(current.identity)) throw new Error("安装包操作正在提交");
          } else if (!await cancel()) throw new Error(state.error || "安装包尚未释放，请先查询原操作");
        },
      }];
    }
    if (state.uninstall) {
      const draft = state.uninstall, action = operation(draft.operationId);
      editorSnapshot = [...editorSnapshot, { identity: draft.identity, label: `${draft.entry.name} 卸载确认`,
        dirty: true, pending: Boolean(action?.pending), unknown: Boolean(action?.unknown),
        discard() {
          if (action?.pending) throw new Error("卸载操作正在提交");
          releasedEditors.push(draft.identity);
          publish({ ...state, uninstall: null });
        },
      }];
    }
    listeners.forEach(listener => listener());
    finishDisposal();
  }
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  const editorSource: ClientEditorSource = { getSnapshot: () => editorSnapshot, subscribe };
  function updateOperation(action: PackageOperation) {
    publish({ ...state, operations: [...state.operations.filter(item => item.id !== action.id), action] });
  }
  function updateDraft(identity: ClientEditorIdentity, patch: Partial<PackageDraft>) {
    if (state.draft?.identity === identity) publish({ ...state, draft: { ...state.draft, ...patch } });
  }
  const busy = () => Boolean(state.draft?.pending || state.operations.some(item => item.pending));
  function selector(draft: PackageDraft): PackageByAttempt | PackageByPreview {
    if (draft.preview) return { kind: "preview", preview_id: draft.preview.preview_id };
    if (!draft.attachment) throw new Error("安装包准备尚未完成");
    return { kind: "attempt", operation_id: draft.attempt, attachment_id: draft.attachment.attachment_id };
  }
  async function cleanup(ids = state.cleanupAttachments) {
    if (!ids.length) return true;
    const ticket = life;
    try {
      await host.discardAttachments(ids);
      if (ticket === life) publish({ ...state, cleanupAttachments: state.cleanupAttachments.filter(id => !ids.includes(id)) });
      return true;
    } catch (error) {
      if (ticket === life) publish({ ...state, cleanupAttachments: [...new Set([...state.cleanupAttachments, ...ids])],
        error: `插件操作已处理，准备文件尚未释放：${errorMessage(error)}` });
      return false;
    }
  }
  async function clearDraft(identity: ClientEditorIdentity) {
    const draft = state.draft;
    if (draft?.identity !== identity) return;
    const attachment = draft.attachment;
    releasedEditors.push(identity);
    publish({ ...state, draft: null });
    if (attachment) await cleanup([attachment.attachment_id]);
  }
  async function closeUnknownPreparation(identity: ClientEditorIdentity) {
    const draft = state.draft;
    if (draft?.identity !== identity || draft.pending || operation(draft.operationId)?.pending
      || !draft.unknown && !operation(draft.operationId)?.unknown) return false;
    const ticket = life;
    await clearDraft(identity);
    if (ticket !== life) return false;
    publish({ ...state, notice: "已关闭本地准备；原操作结果仍未知，可能仍会完成" });
    return true;
  }
  async function settle(action: PackageOperation, result: ClientPackageAccepted | ClientPackageCancelled) {
    const accepted = "operation_id" in result;
    if (!accepted && action.kind !== "cancel") throw new Error("安装包操作结果不匹配");
    if (accepted && (action.kind === "cancel" || result.operation_id !== action.id)) throw new Error("安装包操作结果不匹配");
    updateOperation({ ...action, pending: false, unknown: false, result, error: "" });
    if (state.draft?.operationId === action.id) await clearDraft(state.draft.identity);
    if (state.uninstall?.operationId === action.id) { releasedEditors.push(state.uninstall.identity); publish({ ...state, uninstall: null }); }
    if (accepted) {
      publish({ ...state, notice: "插件变更已加入队列，重启 Windows Shiori 后生效" });
      await catalog.refresh();
    }
  }
  async function recover(id: string) {
    const action = operation(id);
    if (!catalog.getSnapshot().connected || !action?.unknown || action.pending) return false;
    const ticket = life;
    updateOperation({ ...action, pending: true, error: "" });
    try {
      const receipt = await services.request("plugins.operation", { operation_id: action.id, expected_epoch: action.epoch });
      if (ticket !== life) return false;
      if (receipt.operation_id !== action.id || receipt.epoch !== action.epoch) throw new Error("插件操作查询结果不匹配");
      if (!receipt.found || !receipt.result) {
        updateOperation({ ...action, pending: false, error: "原插件操作结果仍未知，未重新执行" });
        return false;
      }
      if ("generation" in receipt.result) {
        const result = receipt.result;
        if (action.kind !== "uninstall" || result.operation_id !== action.id || result.epoch !== action.epoch
          || !result.changed || result.restart_required !== false || result.activation !== "disabled") {
          updateOperation({ ...action, pending: false, error: "原插件操作结果不匹配，未重新执行" });
          return false;
        }
        updateOperation({ ...action, pending: false, unknown: false, result, error: "" });
        if (state.uninstall?.operationId === action.id) {
          releasedEditors.push(state.uninstall.identity);
          publish({ ...state, uninstall: null });
        }
        publish({ ...state, notice: "已禁用，卸载未排队" });
        await catalog.refresh();
        return ticket === life;
      }
      await settle(action, receipt.result);
      return ticket === life;
    } catch (error) {
      if (ticket === life) updateOperation({ ...action, pending: false, error: errorMessage(error) });
      return false;
    }
  }
  async function recoverPreview() {
    const draft = state.draft;
    if (!draft?.attachment || draft.pending || !catalog.getSnapshot().connected) return false;
    const ticket = life;
    updateDraft(draft.identity, { pending: true, error: "" });
    try {
      const result = await services.request("plugins.packages.describe", { expected_epoch: draft.epoch, selector: selector(draft) });
      if (ticket !== life || state.draft?.identity !== draft.identity) return false;
      if (result.found && result.status === "pending") {
        await clearDraft(draft.identity);
        publish({ ...state, notice: "此安装包已进入待重启队列" });
        await catalog.refresh();
        return true;
      }
      if (!result.found || result.status !== "preview" || !result.preview) {
        updateDraft(draft.identity, { pending: false, unknown: true, error: result.error || "原安装包准备结果仍未知" });
        return false;
      }
      if (result.preview.attachment_id !== draft.attachment.attachment_id
        || result.preview.target_candidate_ref !== (draft.candidate?.candidate_ref ?? null)) throw new Error("安装包预览身份不匹配");
      updateDraft(draft.identity, { preview: result.preview, pending: false, unknown: false, mayHavePreview: true });
      return true;
    } catch (error) {
      if (ticket === life) updateDraft(draft.identity, { pending: false, unknown: true, error: errorMessage(error) });
      return false;
    }
  }
  async function cancel() {
    const draft = state.draft;
    if (!draft) return true;
    if (draft.pending) return false;
    const existing = operation(draft.operationId);
    if (existing?.pending) return false;
    if (existing?.unknown) {
      if (await recover(existing.id)) return state.draft === null;
      if (existing.kind === "confirm") return await recoverPreview() && state.draft === null;
      return false;
    }
    if (!draft.mayHavePreview) { await clearDraft(draft.identity); return true; }
    if (!catalog.getSnapshot().connected) return false;
    const action: PackageOperation = { id: crypto.randomUUID(), epoch: draft.epoch, kind: "cancel",
      candidate: draft.candidate?.candidate_ref ?? null, previewId: draft.preview?.preview_id ?? null,
      pending: true, unknown: false, result: null, error: "" };
    const ticket = life;
    updateOperation(action); updateDraft(draft.identity, { operationId: action.id, pending: true, error: "" });
    try {
      const result = await services.request("plugins.packages.cancel", { operation_id: action.id, expected_epoch: action.epoch, selector: selector(draft) });
      if (ticket !== life) return false;
      await settle(action, result);
      return ticket === life;
    } catch (error) {
      if (ticket === life) {
        const unknown = isUncertainClientError(error);
        updateOperation({ ...action, pending: false, unknown, error: errorMessage(error) });
        updateDraft(draft.identity, { pending: false, unknown, error: errorMessage(error) });
      }
      return false;
    }
  }
  function retire(clear: boolean) {
    life++; preparing?.abort(); preparing = null;
    if (clear) releasedEditors = [];
    publish({ ...state, draft: clear ? null : state.draft ? { ...state.draft, pending: false,
      unknown: state.draft.unknown || state.draft.mayHavePreview } : null,
      uninstall: clear ? null : state.uninstall, error: "", notice: "", cleanupAttachments: clear ? [] : state.cleanupAttachments,
      operations: clear ? [] : state.operations.map(item => item.pending ? { ...item, pending: false, unknown: true } : item) });
  }
  const offScope = services.sessions.subscribe(() => {
    const next = services.sessions.getSnapshot().scope;
    if (scope !== next) { scope = next; retire(true); }
  });
  const offEvents = services.subscribeEvents(notification => {
    if (notification.type === "revoked") retire(true);
    else if (notification.type === "disconnected" || notification.type === "resync" && notification.reason === "connection") retire(false);
  });
  function finishDisposal() {
    if (!disposed || disposing || busy()) return;
    disposing = true;
    queueMicrotask(() => {
      void (async () => {
        try {
          if (state.draft && !await cancel()) host.reportError("原安装包准备结果仍待确认，未重复取消或安装");
          if (state.cleanupAttachments.length) await cleanup();
        } finally { offEvents(); offScope(); retire(true); listeners.clear(); }
      })();
    });
  }
  return {
    getSnapshot: () => state, subscribe, editorSource, busy, recover, recoverPreview, cancel, closeUnknownPreparation, cleanupAttachments: cleanup,
    retainedEditors: () => editorSnapshot.map(editor => editor.identity),
    async pickPackage(candidate?: ClientPluginCatalogEntry) {
      const snapshot = catalog.getSnapshot();
      if (disposed || !snapshot.connected || !snapshot.catalog || busy() || Boolean(state.draft || state.uninstall)) return false;
      if (candidate && (!candidate.candidate_ref || !candidate.can_update
        || !snapshot.catalog.plugins.some(entry => entry.candidate_ref === candidate.candidate_ref && entry.trust_ref === candidate.trust_ref && entry.can_update))) return false;
      const identity = { key: "plugin-package", lifetime: ++serial }, ticket = life, draftScope = scope;
      releasedEditors = [];
      const draft: PackageDraft = { identity, epoch: snapshot.catalog.epoch, candidate: candidate ?? null,
        attachment: null, attempt: crypto.randomUUID(), preview: null, mayHavePreview: false,
        pending: true, unknown: false, error: "", operationId: null };
      publish({ ...state, draft, error: "", notice: "" });
      let selections: ClientFileSelection[] = [];
      try {
        const policy = await host.filePolicy("plugin_package");
        if (ticket !== life) return false;
        selections = await host.selectFiles("plugin_package");
        if (ticket !== life) return false;
        if (!selections.length) { publish({ ...state, draft: null }); return false; }
        if (selections.length !== 1 || selections.length > policy.max_count || selections[0].size > policy.max_file_bytes) throw new Error("请选择一个符合大小限制的插件 ZIP");
        preparing = new AbortController();
        const attachment = await host.prepareFile(selections[0], { purpose: "plugin_package" }, preparing.signal);
        preparing = null;
        if (ticket !== life) {
          if (draftScope === services.sessions.getSnapshot().scope) await cleanup([attachment.attachment_id]);
          return false;
        }
        if (attachment.purpose !== "plugin_package") throw new Error("安装包准备用途不匹配");
        host.registerAttachment(attachment);
        updateDraft(identity, { attachment, mayHavePreview: true });
        const response = await services.request("plugins.packages.preview", {
          operation_id: draft.attempt, expected_epoch: draft.epoch, attachment_id: attachment.attachment_id,
          candidate_ref: candidate?.candidate_ref ?? null,
        });
        if (ticket !== life || state.draft?.identity !== identity) return false;
        if (response.preview.attachment_id !== attachment.attachment_id
          || response.preview.target_candidate_ref !== (candidate?.candidate_ref ?? null)) throw new Error("安装包预览身份不匹配");
        updateDraft(identity, { preview: response.preview, pending: false, unknown: false });
        return true;
      } catch (error) {
        if (ticket === life) updateDraft(identity, { pending: false, unknown: Boolean(state.draft?.mayHavePreview) && isUncertainClientError(error),
          mayHavePreview: Boolean(state.draft?.mayHavePreview) && isUncertainClientError(error), error: errorMessage(error) });
        return false;
      } finally { selections.forEach(selection => host.releaseSelection(selection)); }
    },
    async confirm() {
      const draft = state.draft, preview = draft?.preview;
      if (disposed || !draft || !preview || busy() || draft.unknown || operation(draft.operationId)?.unknown || !catalog.getSnapshot().connected) return false;
      if (!Number.isFinite(Date.parse(preview.expires_at)) || Date.parse(preview.expires_at) <= Date.now()) {
        updateDraft(draft.identity, { error: "安装包预览已过期，请取消后重新选择" }); return false;
      }
      const action: PackageOperation = { id: crypto.randomUUID(), epoch: draft.epoch, kind: "confirm",
        candidate: preview.target_candidate_ref, previewId: preview.preview_id, pending: true, unknown: false, result: null, error: "" };
      const ticket = life;
      updateOperation(action); updateDraft(draft.identity, { operationId: action.id, pending: true, error: "" });
      try {
        const result = await services.request("plugins.packages.confirm", { operation_id: action.id, expected_epoch: action.epoch,
          preview_id: preview.preview_id, trust_ref: preview.trust_ref, trusted: true });
        if (ticket !== life) return false;
        await settle(action, result);
        return ticket === life;
      } catch (error) {
        if (ticket === life) {
          const unknown = isUncertainClientError(error);
          updateOperation({ ...action, pending: false, unknown, error: errorMessage(error) });
          updateDraft(draft.identity, { pending: false, unknown, error: errorMessage(error) });
        }
        return false;
      }
    },
    requestUninstall(entry: ClientPluginCatalogEntry) {
      const snapshot = catalog.getSnapshot();
      if (disposed || !snapshot.catalog || !entry.candidate_ref || !entry.can_uninstall || busy() || state.draft) return;
      const unknown = state.operations.find(item => item.epoch === snapshot.catalog?.epoch && item.candidate === entry.candidate_ref && item.kind === "uninstall" && item.unknown);
      releasedEditors = [];
      publish({ ...state, uninstall: { identity: { key: `plugin-uninstall:${entry.candidate_ref}`, lifetime: ++serial },
        entry, epoch: snapshot.catalog.epoch, generation: snapshot.catalog.generation, deleteData: unknown?.deleteData ?? false, operationId: unknown?.id ?? null }, error: "", notice: "" });
    },
    setDeleteData(deleteData: boolean) { if (state.uninstall && !busy() && !operation(state.uninstall.operationId)?.unknown) publish({ ...state, uninstall: { ...state.uninstall, deleteData } }); },
    closeUninstall() { if (!busy()) publish({ ...state, uninstall: null }); },
    async uninstall() {
      const draft = state.uninstall, snapshot = catalog.getSnapshot();
      if (disposed || !draft || !snapshot.connected || !snapshot.catalog || busy() || !draft.entry.candidate_ref) return false;
      if (state.operations.some(item => item.epoch === draft.epoch && item.candidate === draft.entry.candidate_ref && item.unknown)) return false;
      const actual = snapshot.catalog.plugins.find(entry => entry.candidate_ref === draft.entry.candidate_ref && entry.trust_ref === draft.entry.trust_ref);
      if (!actual?.can_uninstall || snapshot.catalog.epoch !== draft.epoch || snapshot.catalog.generation !== draft.generation) {
        publish({ ...state, error: "插件内容或状态已变化，请重新确认卸载" }); return false;
      }
      const action: PackageOperation = { id: crypto.randomUUID(), epoch: draft.epoch, kind: "uninstall", candidate: draft.entry.candidate_ref,
        previewId: null, deleteData: draft.deleteData, pending: true, unknown: false, result: null, error: "" };
      const ticket = life;
      updateOperation(action); publish({ ...state, uninstall: { ...draft, operationId: action.id } });
      try {
        const request: ClientRequestMap["plugins.packages.uninstall"] = { operation_id: action.id, expected_epoch: action.epoch,
          candidate_ref: draft.entry.candidate_ref, expected_generation: draft.generation, delete_data: draft.deleteData };
        const result = await services.request("plugins.packages.uninstall", request);
        if (ticket !== life) return false;
        await settle(action, result);
        return ticket === life;
      } catch (error) {
        if (ticket === life) updateOperation({ ...action, pending: false, unknown: isUncertainClientError(error), error: errorMessage(error) });
        return false;
      }
    },
    dispose() { disposed = true; preparing?.abort(); listeners.clear(); finishDisposal(); },
  };
}

export type PluginPackageController = ReturnType<typeof createPluginPackageController>;
