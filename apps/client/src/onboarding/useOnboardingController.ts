import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientRole } from "../api/responses.generated";
import type { SettingsController } from "../settings/settingsController";
import { loadOnboardingData } from "./onboardingData";
import { completeOnboarding, isOnboardingSkipped, loadScopedOnboardingProgress, onboardingKeys, onboardingVersion, reconcileOnboarding } from "./onboardingState";

/** Actual shell capabilities; Windows process and Web tab identity stay in their adapters. */
export type OnboardingHost = {
  scope: string;
  sessionId: string;
  storage: Pick<Storage, "getItem" | "setItem">;
  sessionStorage: Pick<Storage, "getItem" | "setItem">;
  migrateWindowsProgress?: boolean;
  enterWorkspace(role: ClientRole): Promise<boolean>;
  reconnect(): Promise<void>;
};

/** Tutorial metadata and navigation lifecycle, reading existing settings/session owners. */
export function createOnboardingController(services: ClientApplicationServices, settings: SettingsController, host: OnboardingHost) {
  let life = 0, read = 0, ready = false;
  const listeners = new Set<() => void>();
  const identified = Boolean(host.scope && host.sessionId);
  const progress = identified ? loadScopedOnboardingProgress(host.storage, host.scope, host.migrateWindowsProgress) : null;
  let state = { progress, dismissed: identified && isOnboardingSkipped(host.sessionStorage, host.scope, host.sessionId, host.migrateWindowsProgress),
    loading: false, loaded: false, entering: false, error: "", settingsOpen: false };
  const publish = (next: typeof state) => { state = next; listeners.forEach(listener => listener()); };
  const finished = () => state.progress?.version === onboardingVersion && state.progress.completed;
  function observe() {
    const snapshot = settings.getSnapshot().snapshot;
    if (!identified || !state.loaded || !snapshot) return;
    const next = reconcileOnboarding(state.progress, snapshot.models.length > 0, services.sessions.getSnapshot().roles.length > 0);
    if (JSON.stringify(next) === JSON.stringify(state.progress)) return;
    host.storage.setItem(onboardingKeys(host.scope).progress, JSON.stringify(next));
    publish({ ...state, progress: next });
  }
  async function refresh() {
    if (!ready || !identified) return null;
    const ticket = life, version = ++read, generation = services.resources.generation;
    publish({ ...state, loading: true, error: "" });
    try {
      const data = await loadOnboardingData(services, settings);
      if (ticket !== life || version !== read || generation !== services.resources.generation || !ready) return null;
      const next = reconcileOnboarding(state.progress, data.settings.models.length > 0, data.roles.length > 0);
      host.storage.setItem(onboardingKeys(host.scope).progress, JSON.stringify(next));
      publish({ ...state, progress: next, loaded: true, loading: false });
      return data;
    } catch (error) {
      if (ticket === life && version === read && generation === services.resources.generation) publish({ ...state, loading: false, error: error instanceof Error ? error.message : "首次设置读取失败。" });
      return null;
    }
  }
  async function enterWorkspace(role: ClientRole) {
    if (!state.progress || state.entering) return;
    const ticket = life, generation = services.resources.generation;
    publish({ ...state, entering: true, error: "" });
    try {
      const data = await refresh(), selected = data?.roles.find(item => item.id === role.id);
      if (!selected || ticket !== life || generation !== services.resources.generation) return;
      if (!await host.enterWorkspace(selected)) throw new Error("无法进入角色工作区，请重试。");
      if (ticket !== life || generation !== services.resources.generation || !state.progress) return;
      const completed = completeOnboarding(state.progress);
      host.storage.setItem(onboardingKeys(host.scope).progress, JSON.stringify(completed));
      publish({ ...state, progress: completed });
    } catch (error) {
      if (ticket === life && generation === services.resources.generation) publish({ ...state, error: error instanceof Error ? error.message : "进入工作区失败。" });
    } finally {
      if (ticket === life) publish({ ...state, entering: false });
    }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect(value: boolean) { ready = value; if (!value) { read++; publish({ ...state, loading: false }); } },
    dispose() { life++; read++; }, refresh, enterWorkspace, finished, observe,
    skip() {
      if (state.entering || !identified) return;
      const progress = state.progress ?? reconcileOnboarding(null, false, false);
      host.storage.setItem(onboardingKeys(host.scope).progress, JSON.stringify(progress));
      host.sessionStorage.setItem(onboardingKeys(host.scope).skip, host.sessionId);
      publish({ ...state, progress, dismissed: true });
    },
    async retry() { await host.reconnect(); return refresh(); },
    setSettingsOpen(settingsOpen: boolean) { publish({ ...state, settingsOpen }); },
  };
}

/** First-run flow shares settings transactions and the sole role cache with ordinary pages. */
export function useOnboardingController({ services, settings, host, ready, lifetime }: {
  services: ClientApplicationServices; settings: SettingsController; host: OnboardingHost; ready: boolean; lifetime: string;
}) {
  const owner = useMemo(() => createOnboardingController(services, settings, host), [services, settings, host]);
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
  const settingsState = useSyncExternalStore(settings.subscribe, settings.getSnapshot, settings.getSnapshot);
  const sessions = useSyncExternalStore(services.sessions.subscribe, services.sessions.getSnapshot, services.sessions.getSnapshot);
  useEffect(() => owner.dispose, [owner, lifetime]);
  useEffect(() => {
    const settingsOff = settings.subscribe(owner.observe), rolesOff = services.sessions.subscribe(owner.observe);
    return () => { settingsOff(); rolesOff(); };
  }, [owner, settings, services]);
  useEffect(() => { owner.connect(ready); if (ready && !owner.finished()) void owner.refresh(); }, [owner, ready, lifetime]);
  const data = state.loaded && settingsState.snapshot ? { settings: settingsState.snapshot, roles: sessions.roles } : null;
  return { ...state, ...owner, data, visible: !owner.finished() && !state.dismissed, canSkip: Boolean(host.scope && host.sessionId) && !state.entering };
}
/** Shared onboarding state, with platform chrome supplied by each client. */
export type OnboardingController = ReturnType<typeof useOnboardingController>;
