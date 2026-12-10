import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientResponseMap } from "../api/responses.generated";
import { acceptSettingsDraft, safeSettingsError, settingsDraft, settingsEqual, settingsPatch } from "./settingsDraft";
import { createModelRegistration, isModelRegistrationComplete } from "./modelRegistration";
import { SettingsSaveQueue } from "./settingsSaveQueue";
import type { ModelRegistrationFormData, SettingsDraftUpdater, SettingsFormData, SettingsSavePhase, SettingsSnapshot } from "./settingsPageTypes";
import type { ActiveClientEditor, ClientEditorIdentity, ClientEditorSource } from "../navigation/clientLeaveGuard";

/** Settings, model selection and unfinished form state have one root lifetime. */
export function createSettingsController(services: ClientApplicationServices) {
  const initial = () => ({ snapshot: null as SettingsSnapshot | null, draft: null as SettingsFormData | null,
    loading: false, loadError: "", savePhase: "idle" as SettingsSavePhase, statusMessage: "", stale: false,
    selectedModelId: null as string | null, newModel: null as ModelRegistrationFormData | null, explicitModel: false,
    pendingRemoval: null as ClientResponseMap["models.removalPlan"] | null, removalError: "", removalLoading: false });
  let state = initial(), life = 0, readVersion = 0, removalVersion = 0, ready = false, active = false;
  let identity: ClientEditorIdentity = { key: "settings", lifetime: life };
  let editorSnapshot: readonly ActiveClientEditor[] = [];
  let refreshScheduled = false;
  let reading: { life: number; version: number; work: Promise<SettingsSnapshot | null> } | null = null;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  const publish = (next: typeof state) => {
    state = next;
    editorSnapshot = [{ identity, label: "设置", dirty: dirty() || Boolean(state.newModel),
      pending: state.savePhase === "saving", unknown: state.savePhase === "unknown" || state.savePhase === "refresh-error",
      discard() {
        if (state.savePhase === "saving") throw new Error("设置正在提交，请等待操作结束");
        readVersion++; removalVersion++;
        // Leaving the client only forgets local intent; never retry an uncertain write.
        queue.reset(state.snapshot);
        publish({ ...state, draft: state.snapshot ? settingsDraft(state.snapshot) : null,
          newModel: null, selectedModelId: null, explicitModel: false, pendingRemoval: null,
          loading: false, removalLoading: false, savePhase: "idle", statusMessage: "", stale: true });
      },
    }];
    listeners.forEach(listener => listener());
  };
  const editorSource: ClientEditorSource = { getSnapshot: () => editorSnapshot, subscribe };
  const dirty = () => Boolean(state.snapshot && state.draft && Object.keys(settingsPatch(state.snapshot, state.draft)).length);
  const queue = new SettingsSaveQueue({ request: services.request,
    onApplied(snapshot, submitted) {
      readVersion++;
      const draft = state.draft ? acceptSettingsDraft(state.draft, submitted, snapshot) : settingsDraft(snapshot);
      publish({ ...state, snapshot, draft, stale: false, loadError: "" });
      queue.settleDraft(draft, settingsDraft(snapshot));
    },
    onStatus(savePhase, statusMessage) { publish({ ...state, savePhase, statusMessage }); },
  });
  async function readSettings(discard: boolean): Promise<SettingsSnapshot | null> {
    if (!ready) return null;
    const ticket = life, read = ++readVersion, generation = services.resources.generation;
    publish({ ...state, loading: true, loadError: "" });
    try {
      const snapshot = await services.request("settings.read", {});
      if (ticket !== life || read !== readVersion || generation !== services.resources.generation || !ready) return null;
      const preserve = !discard && (queue.hasPendingWork || dirty());
      if (preserve) {
        // Keep the original expected version and exact attempt. A generation
        // conflict is resolved by the existing explicit reload decision.
        publish({ ...state, loading: false, stale: !state.snapshot || snapshot.epoch !== state.snapshot.epoch || snapshot.generation !== state.snapshot.generation });
      } else {
        if (discard) queue.reset(snapshot); else queue.seed(snapshot);
        publish({ ...state, snapshot, draft: settingsDraft(snapshot), loading: false, loadError: "", stale: false,
          ...(discard ? { savePhase: "idle" as const, statusMessage: "", pendingRemoval: null } : {}) });
      }
      return snapshot;
    } catch (error) {
      if (ticket === life && read === readVersion && generation === services.resources.generation && ready) {
        publish({ ...state, loading: false, loadError: safeSettingsError(error, state.draft ?? undefined) });
      }
      return null;
    }
  }
  function load(discard = false): Promise<SettingsSnapshot | null> {
    if (!discard && reading?.life === life && reading.version === readVersion) return reading.work;
    const work = readSettings(discard);
    reading = { life, version: readVersion, work };
    void work.finally(() => { if (reading?.work === work) reading = null; });
    return work;
  }
  function scheduleRead() {
    if (refreshScheduled) return;
    refreshScheduled = true;
    queueMicrotask(() => { refreshScheduled = false; if (ready && (active || state.snapshot)) void load(); });
  }
  const updateDraft: SettingsDraftUpdater = mutate => {
    if (!state.draft || !state.snapshot) return;
    const draft = mutate(structuredClone(state.draft));
    if (settingsEqual(draft, state.draft)) return;
    readVersion++;
    publish({ ...state, draft, loading: false });
    queue.enqueue(draft, settingsDraft(state.snapshot));
  };
  function startModel(explicit = false) {
    const model = state.newModel ?? createModelRegistration();
    removalVersion++;
    publish({ ...state, newModel: model, explicitModel: explicit, selectedModelId: model.id, pendingRemoval: null, removalLoading: false });
  }
  function addModel(model: ModelRegistrationFormData) {
    updateDraft(draft => ({ ...draft, models: [...draft.models.filter(item => item.id !== model.id), model] }));
    publish({ ...state, selectedModelId: model.id, newModel: null });
  }
  function updateModel(id: string, mutate: (model: ModelRegistrationFormData) => ModelRegistrationFormData) {
    if (state.newModel?.id === id) {
      const model = mutate(structuredClone(state.newModel));
      if (!state.explicitModel && isModelRegistrationComplete(model)) addModel(model);
      else publish({ ...state, newModel: model });
      return;
    }
    updateDraft(draft => ({ ...draft, models: draft.models.map(model => model.id === id ? mutate(model) : model) }));
  }
  async function requestRemoval(id: string) {
    const ticket = life, generation = services.resources.generation, intent = ++removalVersion;
    publish({ ...state, removalLoading: true, removalError: "" });
    try {
      const plan = await services.request("models.removalPlan", { id });
      if (ticket === life && generation === services.resources.generation && intent === removalVersion) publish({ ...state, pendingRemoval: plan });
    } catch (error) {
      if (ticket === life && generation === services.resources.generation && intent === removalVersion) publish({ ...state, removalError: safeSettingsError(error, state.draft ?? undefined) });
    } finally {
      if (ticket === life && generation === services.resources.generation && intent === removalVersion) publish({ ...state, removalLoading: false });
    }
  }
  function confirmRemoval() {
    const plan = state.pendingRemoval;
    if (!plan) return;
    updateDraft(draft => ({ ...draft, models: draft.models.filter(model => model.id !== plan.id),
      removals: [...draft.removals.filter(item => item.id !== plan.id), { id: plan.id, confirmed_references: plan.references.map(({ role_id, slot }) => ({ role_id, slot })) }] }));
    publish({ ...state, pendingRemoval: null, selectedModelId: null });
  }
  async function submitModel(): Promise<boolean> {
    const model = state.newModel ?? state.draft?.models.find(item => item.id === state.selectedModelId);
    if (!model || !isModelRegistrationComplete(model) || !state.snapshot) return false;
    const ticket = life, id = model.id;
    if (state.newModel) addModel(model);
    if (state.savePhase === "unknown" || state.savePhase === "refresh-error" || state.savePhase === "error") queue.retry();
    else queue.flush();
    return new Promise(resolve => {
      const check = () => {
        if (ticket !== life) { listeners.delete(check); resolve(false); }
        else if (state.savePhase === "error" || state.savePhase === "unknown" || state.savePhase === "refresh-error") { listeners.delete(check); resolve(false); }
        else if (state.savePhase === "idle" && state.snapshot?.models.some(item => item.id === id)) { listeners.delete(check); resolve(true); }
      };
      listeners.add(check); check();
    });
  }
  function revoke() { life++; readVersion++; identity = { key: "settings", lifetime: life }; queue.reset(); publish(initial()); }
  function connect(next: boolean) { ready = next; queue.setConnected(next); if (!next) { readVersion++; publish({ ...state, loading: false }); } }
  function subscribeEvents() {
    return services.subscribeEvents(notification => {
      if (notification.type === "revoked") { connect(false); revoke(); }
      else if (notification.type === "disconnected") connect(false);
      else if (notification.type === "resync") { if (notification.reason === "connection") connect(true); scheduleRead(); }
      else if (notification.event.method === "runtime.applied") scheduleRead();
    });
  }
  return {
    getSnapshot: () => state,
    isConnected: () => ready,
    hasSubmittedCredential: (id: string) => queue.hasSubmittedCredential(id),
    subscribe, editorSource,
    subscribeEvents, connect, revoke, load, dirty, updateDraft, startModel, updateModel, submitModel, requestRemoval, confirmRemoval,
    setActive(value: boolean) { active = value; },
    selectModel(id: string | null) { removalVersion++; publish({ ...state, selectedModelId: id, pendingRemoval: null, removalLoading: false }); },
    discardNewModel() { publish({ ...state, newModel: null, selectedModelId: null }); },
    cancelRemoval() { removalVersion++; publish({ ...state, pendingRemoval: null, removalLoading: false }); },
    retrySave() { queue.retry(); },
    reloadSettings() { return load(true); },
  };
}
/** Stable settings domain owner created once by the shell hook. */
export type SettingsController = ReturnType<typeof createSettingsController>;
