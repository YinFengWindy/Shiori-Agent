import { errorMessage } from "@yinfengwindy/shiori-sdk";
import { autosaveDebounceMs } from "@yinfengwindy/shiori-sdk/host-internal";
import { isUncertainClientError } from "../api/clientApi";
import type { ClientPluginCatalogEntry, ClientPluginConfigSnapshot, ClientProtectedField, InstanceApplied } from "../api/responses.generated";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ActiveClientEditor, ClientEditorIdentity, ClientEditorSource } from "../navigation/clientLeaveGuard";
import type { PluginCatalogController } from "./pluginCatalogController";
import { configArrayBaseline, configPathContains, configPathKey, configValueAt, emptyPluginConfigDraft, parseConfigInput, pluginConfigChanges, reconcileSavedArrays,
  type ConfigOrdinaryDraft, type ConfigProtectedDraft, type PluginConfigDraft } from "./pluginConfigDraft";

/** Safe history destination; a replaced schema/candidate never inherits this target. */
export type PluginConfigTarget = Readonly<{ epoch: string; candidateRef: string; schemaRevision: string }>;
/** One root-owned editor, including invalid text and later input while saving. */
export type PluginConfigEditor = {
  identity: ClientEditorIdentity; target: PluginConfigTarget; snapshot: ClientPluginConfigSnapshot | null;
  draft: PluginConfigDraft; loading: boolean; pending: boolean; unknown: boolean; stale: boolean; discarded: boolean;
  saveFailed: boolean; needsReadback: boolean; submittedOrdinary: Record<string, number>; error: string; notice: string;
};
type ConfigOperation = { id: string; target: PluginConfigTarget; pending: boolean; unknown: boolean; result: InstanceApplied | null;
  ordinary: Record<string, number>; protected: Record<string, number> };
const targetKey = (target: PluginConfigTarget) => JSON.stringify([target.epoch, target.candidateRef, target.schemaRevision]);
const dirty = (editor: PluginConfigEditor) => Boolean(Object.keys(editor.draft.ordinary).length || Object.keys(editor.draft.protected).length);

/** Config workspaces share actual public transactions and survive every shell route. */
export function createPluginConfigController(services: ClientApplicationServices, catalog: PluginCatalogController) {
  let state = { editors: [] as PluginConfigEditor[], preparing: [] as string[], error: "" };
  let scope = services.sessions.getSnapshot().scope, life = 0, serial = 0, inputVersion = 0;
  const reads = new Map<string, number>(), operations = new Map<string, ConfigOperation>();
  const preparations = new Map<string, Promise<PluginConfigTarget | null>>();
  const autosaves = new Map<ClientEditorIdentity, ReturnType<typeof setTimeout>>();
  const listeners = new Set<() => void>();
  let editorSnapshot: readonly ActiveClientEditor[] = [], lastCatalog = catalog.getSnapshot().catalog;
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  function publish(next: typeof state) {
    state = next;
    editorSnapshot = state.editors.map(editor => ({ identity: editor.identity, label: editor.snapshot?.plugin_id ?? "插件配置",
      dirty: dirty(editor), pending: editor.pending, unknown: editor.unknown && !editor.discarded,
      discard() {
        const current = state.editors.find(item => item.identity === editor.identity);
        if (!current) throw new Error("插件配置编辑已失效");
        if (current.pending) throw new Error("插件配置正在提交");
        cancelAutosave(current.identity);
        updateEditor(current.identity, { draft: emptyPluginConfigDraft(), discarded: true, saveFailed: false, error: "" });
      },
    }));
    listeners.forEach(listener => listener());
  }
  const editorSource: ClientEditorSource = { getSnapshot: () => editorSnapshot, subscribe };
  const find = (target: PluginConfigTarget) => state.editors.find(editor => targetKey(editor.target) === targetKey(target));
  function updateEditor(identity: ClientEditorIdentity, patch: Partial<PluginConfigEditor>) {
    publish({ ...state, editors: state.editors.map(editor => editor.identity === identity ? { ...editor, ...patch } : editor) });
  }
  function cancelAutosave(identity: ClientEditorIdentity) {
    clearTimeout(autosaves.get(identity));
    autosaves.delete(identity);
  }
  function scheduleAutosave(editor: PluginConfigEditor) {
    cancelAutosave(editor.identity);
    // Protected replacements and clears are submitted together after explicit confirmation.
    const ordinary = Object.values(editor.draft.ordinary);
    if (!ordinary.length || ordinary.some(input => input.invalid) || Object.keys(editor.draft.protected).length
      || editor.pending || editor.unknown || editor.stale || editor.loading || editor.needsReadback || editor.saveFailed
      || editor.snapshot?.status !== "editable" || !catalog.getSnapshot().connected) return;
    autosaves.set(editor.identity, setTimeout(() => {
      autosaves.delete(editor.identity);
      if (find(editor.target)?.identity === editor.identity) void save(editor.target);
    }, autosaveDebounceMs));
  }
  function updateDraft(editor: PluginConfigEditor, draft: PluginConfigDraft) {
    const next = { ...editor, draft, discarded: false, notice: "", saveFailed: false,
      error: editor.saveFailed && !editor.unknown ? "" : editor.error };
    updateEditor(editor.identity, next);
    scheduleAutosave(next);
  }
  function ensure(target: PluginConfigTarget, snapshot: ClientPluginConfigSnapshot | null = null) {
    const existing = find(target);
    if (existing) return existing;
    const key = targetKey(target), action = operations.get(key);
    const editor: PluginConfigEditor = { identity: { key, lifetime: ++serial }, target: { ...target }, snapshot,
      draft: emptyPluginConfigDraft(), loading: false, pending: Boolean(action?.pending), unknown: Boolean(action?.unknown),
      stale: false, discarded: false, saveFailed: false, needsReadback: false, submittedOrdinary: {}, error: "", notice: "" };
    publish({ ...state, editors: [...state.editors, editor] });
    return editor;
  }
  function stale(editor: PluginConfigEditor, message: string) {
    cancelAutosave(editor.identity);
    updateEditor(editor.identity, { stale: true, loading: false, error: message,
      draft: { ...editor.draft, protected: {} } });
  }
  function accept(editor: PluginConfigEditor, snapshot: ClientPluginConfigSnapshot) {
    if (snapshot.epoch !== editor.target.epoch || snapshot.candidate_ref !== editor.target.candidateRef
      || snapshot.schema_revision !== editor.target.schemaRevision) { stale(editor, "插件或配置结构已变化，请重新打开当前插件配置"); return false; }
    const ordinary = editor.needsReadback ? Object.fromEntries(Object.entries(editor.draft.ordinary)
      .filter(([key, input]) => input.version !== editor.submittedOrdinary[key])
      .map(([key, input]) => [key, key in editor.submittedOrdinary ? reconcileSavedArrays(input, snapshot) : input])) : editor.draft.ordinary;
    const next = { ...editor, snapshot, loading: false, stale: false, needsReadback: false,
      submittedOrdinary: {}, draft: { ...editor.draft, ordinary }, error: editor.saveFailed ? editor.error : "" };
    updateEditor(editor.identity, next);
    scheduleAutosave(next);
    return true;
  }
  async function refresh(target: PluginConfigTarget) {
    const editor = find(target);
    if (!editor || !catalog.getSnapshot().connected) return false;
    const key = targetKey(target), ticket = life, version = (reads.get(key) ?? 0) + 1;
    cancelAutosave(editor.identity);
    reads.set(key, version); updateEditor(editor.identity, { loading: true });
    try {
      const snapshot = await services.request("plugin.config.read", { candidate_ref: target.candidateRef });
      if (ticket !== life || reads.get(key) !== version) return false;
      const current = find(target);
      return current?.identity === editor.identity ? accept(current, snapshot) : false;
    } catch (error) {
      if (ticket === life && reads.get(key) === version) updateEditor(editor.identity, { loading: false, error: errorMessage(error) });
      return false;
    }
  }
  function retire(clear: boolean) {
    for (const identity of autosaves.keys()) cancelAutosave(identity);
    life++; reads.clear(); preparations.clear();
    if (clear) operations.clear();
    else for (const [key, action] of operations) if (action.pending) operations.set(key, { ...action, pending: false, unknown: true });
    publish({ editors: clear ? [] : state.editors.map(editor => ({ ...editor, loading: false, pending: false,
      unknown: editor.unknown || Boolean(operations.get(targetKey(editor.target))?.unknown) })), preparing: [], error: "" });
  }
  function settle(action: ConfigOperation, result: InstanceApplied) {
    if (result.operation_id !== action.id || result.epoch !== action.target.epoch) throw new Error("插件配置保存结果不匹配");
    const key = targetKey(action.target);
    operations.set(key, { ...action, pending: false, unknown: false, result });
    reads.set(key, (reads.get(key) ?? 0) + 1);
    const editor = find(action.target);
    if (editor) updateEditor(editor.identity, { pending: false, unknown: false, saveFailed: false, needsReadback: true,
      submittedOrdinary: action.ordinary, notice: "已保存", error: "",
      draft: { ordinary: Object.fromEntries(Object.entries(editor.draft.ordinary).map(([path, input]) => [path,
        input.submitted?.operationId === action.id
          ? { ...input, baseline: input.submitted.value, submitted: undefined } : input])),
        protected: Object.fromEntries(Object.entries(editor.draft.protected)
        .filter(([path, input]) => input.version !== action.protected[path])) } });
  }
  async function save(target: PluginConfigTarget) {
    const editor = find(target), existing = operations.get(targetKey(target));
    if (!editor?.snapshot || editor.loading || editor.pending || editor.unknown || editor.stale || editor.needsReadback
      || existing?.unknown || !catalog.getSnapshot().connected || editor.snapshot.status !== "editable") return false;
    cancelAutosave(editor.identity);
    const ticket = life, key = targetKey(target);
    try {
      const changes = pluginConfigChanges(editor.snapshot, editor.draft);
      if (!changes.length) { updateEditor(editor.identity, { draft: emptyPluginConfigDraft(), saveFailed: false, error: "" }); return true; }
      const action: ConfigOperation = { id: crypto.randomUUID(), target: { ...target }, pending: true, unknown: false, result: null,
        ordinary: Object.fromEntries(Object.entries(editor.draft.ordinary).map(([path, input]) => [path, input.version])),
        protected: Object.fromEntries(Object.entries(editor.draft.protected).map(([path, input]) => [path, input.version])) };
      operations.set(key, action);
      // This submitted input belongs to the living draft, not the operation
      // ledger. Discard removes it even when only a receipt query survives.
      updateEditor(editor.identity, { pending: true, saveFailed: false, error: "", notice: "", draft: { ...editor.draft,
        ordinary: Object.fromEntries(Object.entries(editor.draft.ordinary).map(([path, input]) => [path,
          { ...input, submitted: { operationId: action.id, value: input.value } }])) } });
      const result = await services.request("plugin.config.patch", { operation_id: action.id, expected_epoch: target.epoch,
        candidate_ref: target.candidateRef, schema_revision: target.schemaRevision, base_config_revision: editor.snapshot.config_revision, changes });
      if (ticket !== life || operations.get(key)?.id !== action.id) return false;
      settle(action, result);
      await refresh(target);
      return ticket === life;
    } catch (error) {
      if (ticket === life) {
        const action = operations.get(key), unknown = Boolean(action?.pending) && isUncertainClientError(error);
        if (action?.pending) operations.set(key, { ...action, pending: false, unknown });
        const current = find(target);
        updateEditor(editor.identity, { pending: false, unknown, saveFailed: !unknown, error: unknown ? "配置保存结果待确认，未自动重试" : errorMessage(error),
          ...(current && !unknown ? { draft: { ...current.draft, ordinary: Object.fromEntries(Object.entries(current.draft.ordinary)
            .map(([path, input]) => [path, input.submitted?.operationId === action?.id ? { ...input, submitted: undefined } : input])) } } : {}) });
      }
      return false;
    }
  }
  const offCatalog = catalog.subscribe(() => {
    const current = catalog.getSnapshot().catalog;
    if (current === lastCatalog) return;
    lastCatalog = current;
    if (!current) return;
    for (const editor of state.editors) {
      if (editor.target.epoch !== current.epoch || !current.plugins.some(entry => entry.candidate_ref === editor.target.candidateRef && entry.has_config_schema)) stale(editor, "原插件候选已不可用");
      else void refresh(editor.target);
    }
  });
  const offScope = services.sessions.subscribe(() => {
    const next = services.sessions.getSnapshot().scope;
    if (scope !== next) { scope = next; retire(true); }
  });
  const offEvents = services.subscribeEvents(notification => {
    if (notification.type === "revoked") retire(true);
    else if (notification.type === "disconnected") retire(false);
    else if (notification.type === "resync") {
      if (notification.reason === "connection") retire(false); else for (const [key, version] of reads) reads.set(key, version + 1);
      for (const editor of state.editors) void refresh(editor.target);
    } else if (notification.event.method === "plugin.config.updated") {
      const event = notification.event.payload;
      for (const editor of state.editors) if (editor.target.candidateRef === event.candidate_ref) {
        if (editor.target.epoch !== event.epoch || editor.target.schemaRevision !== event.schema_revision) stale(editor, "插件配置结构已变化，请重新打开");
        else void refresh(editor.target);
      }
    }
  });
  return {
    getSnapshot: () => state, subscribe, editorSource, refresh, editorFor: find,
    retainedEditors(target: PluginConfigTarget | null) { const editor = target ? find(target) : undefined; return editor ? [editor.identity] : []; },
    prepareCandidate(entry: ClientPluginCatalogEntry): Promise<PluginConfigTarget | null> {
      const source = catalog.getSnapshot();
      const candidate = entry.candidate_ref;
      if (!source.connected || !source.catalog || !candidate || !entry.has_config_schema
        || !source.catalog.plugins.some(item => item.candidate_ref === candidate && item.trust_ref === entry.trust_ref)) return Promise.resolve(null);
      const existing = preparations.get(candidate);
      if (existing) return existing;
      const ticket = life;
      publish({ ...state, preparing: [...state.preparing, candidate], error: "" });
      const work = (async () => {
        try {
          const snapshot = await services.request("plugin.config.read", { candidate_ref: candidate });
          if (ticket !== life) return null;
          if (snapshot.epoch !== source.catalog!.epoch || snapshot.candidate_ref !== candidate
            || !catalog.getSnapshot().catalog?.plugins.some(item => item.candidate_ref === candidate && item.trust_ref === entry.trust_ref)) throw new Error("插件候选已变化，请重新选择");
          const target: PluginConfigTarget = { epoch: snapshot.epoch, candidateRef: candidate, schemaRevision: snapshot.schema_revision };
          const editor = ensure(target, snapshot);
          accept(editor, snapshot);
          return target;
        } catch (error) { if (ticket === life) publish({ ...state, error: errorMessage(error) }); return null; }
        finally {
          if (ticket === life) { preparations.delete(candidate); publish({ ...state, preparing: state.preparing.filter(item => item !== candidate) }); }
        }
      })();
      preparations.set(candidate, work);
      return work;
    },
    openTarget(target: PluginConfigTarget) { const editor = ensure(target); if (!editor.snapshot && !editor.loading) void refresh(target); },
    closeTarget(target: PluginConfigTarget) {
      const editor = find(target);
      if (!editor) return;
      if (editor.pending || dirty(editor) || editor.unknown && !editor.discarded) throw new Error("请先确认离开插件配置");
      const key = targetKey(target); reads.set(key, (reads.get(key) ?? 0) + 1);
      publish({ ...state, editors: state.editors.filter(item => item.identity !== editor.identity) });
    },
    updateValue(identity: ClientEditorIdentity, path: string[], value: unknown) {
      const editor = state.editors.find(item => item.identity === identity);
      if (!editor?.snapshot || editor.stale) return;
      const key = configPathKey(path), before = editor.draft.ordinary[key];
      const input: ConfigOrdinaryDraft = { path: [...path], mode: "set", value, text: null, format: null, invalid: "", version: ++inputVersion,
        baseline: before ? before.baseline : configValueAt(editor.snapshot.values, path),
        submitted: before?.submitted,
        arrays: before?.arrays ?? editor.snapshot.atomic_fields.filter(field => configPathContains(path, field.path)).map(field => configArrayBaseline(editor.snapshot!, field)) };
      updateDraft(editor, { ...editor.draft, ordinary: { ...editor.draft.ordinary, [key]: input } });
    },
    updateText(identity: ClientEditorIdentity, path: string[], text: string, format: "json" | "number") {
      const editor = state.editors.find(item => item.identity === identity);
      if (!editor?.snapshot || editor.stale) return;
      const key = configPathKey(path), before = editor.draft.ordinary[key], parsed = parseConfigInput(text, format);
      const input: ConfigOrdinaryDraft = { path: [...path], mode: "set", ...parsed, text, format, version: ++inputVersion,
        baseline: before ? before.baseline : configValueAt(editor.snapshot.values, path),
        submitted: before?.submitted,
        arrays: before?.arrays ?? editor.snapshot.atomic_fields.filter(field => configPathContains(path, field.path)).map(field => configArrayBaseline(editor.snapshot!, field)) };
      updateDraft(editor, { ...editor.draft, ordinary: { ...editor.draft.ordinary, [key]: input } });
    },
    unset(identity: ClientEditorIdentity, path: string[]) {
      const editor = state.editors.find(item => item.identity === identity);
      if (!editor?.snapshot || editor.stale) return;
      const key = configPathKey(path), before = editor.draft.ordinary[key];
      const input: ConfigOrdinaryDraft = { path: [...path], mode: "unset", value: undefined, text: null, format: null, invalid: "", version: ++inputVersion,
        baseline: before ? before.baseline : configValueAt(editor.snapshot.values, path),
        submitted: before?.submitted,
        arrays: before?.arrays ?? editor.snapshot.atomic_fields.filter(field => configPathContains(path, field.path)).map(field => configArrayBaseline(editor.snapshot!, field)) };
      updateDraft(editor, { ...editor.draft, ordinary: { ...editor.draft.ordinary, [key]: input } });
    },
    editProtected(identity: ClientEditorIdentity, path: ClientProtectedField["path"], action: "keep" | "replace" | "clear", text = "", format: "text" | "json" = "text") {
      const editor = state.editors.find(item => item.identity === identity);
      if (!editor?.snapshot || editor.stale) return;
      const key = configPathKey(path), previous = editor.draft.protected[key];
      const fields = { ...editor.draft.protected };
      if (action === "keep") delete fields[key];
      else {
        const parsed = format === "json" && action === "replace" ? parseConfigInput(text, "json") : { value: text, invalid: "" };
        const atomic = editor.snapshot.atomic_fields.find(field => configPathContains(field.path, path));
        const input: ConfigProtectedDraft = { path: [...path], edit: action === "clear" ? { action } : { action, value: parsed.value },
          text: action === "replace" ? text : "", format, invalid: parsed.invalid || (action === "replace" && !text.trim() ? "替换内容不能为空；如需删除请选择清空" : ""),
          version: ++inputVersion, atomic: previous?.atomic ?? (atomic ? configArrayBaseline(editor.snapshot, atomic) : null) };
        fields[key] = input;
      }
      updateDraft(editor, { ...editor.draft, protected: fields });
    },
    save,
    async recover(target: PluginConfigTarget) {
      const key = targetKey(target), action = operations.get(key), editor = find(target);
      if (!action?.unknown || action.pending || !catalog.getSnapshot().connected) return false;
      const ticket = life;
      operations.set(key, { ...action, pending: true });
      if (editor) updateEditor(editor.identity, { pending: true, error: "" });
      try {
        const receipt = await services.request("plugin.config.operation", { operation_id: action.id, expected_epoch: target.epoch });
        if (ticket !== life) return false;
        if (receipt.operation_id !== action.id || receipt.epoch !== target.epoch) throw new Error("配置查询结果不匹配");
        if (!receipt.found || !receipt.result) throw new Error("原配置操作结果仍未知；未重新执行");
        settle(action, receipt.result); await refresh(target);
        return ticket === life;
      } catch (error) {
        if (ticket === life) {
          operations.set(key, { ...action, pending: false });
          if (editor) updateEditor(editor.identity, { pending: false, unknown: true, error: errorMessage(error) });
        }
        return false;
      }
    },
    dispose() { offEvents(); offScope(); offCatalog(); retire(true); listeners.clear(); },
  };
}

export type PluginConfigController = ReturnType<typeof createPluginConfigController>;
