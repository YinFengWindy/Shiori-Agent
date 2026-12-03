import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import { createSettingsController } from "./settingsController";

/** One root owner shared by settings, onboarding and host feature consumers. */
export function useSettingsPageController({ services, lifetime, ready, activate }: {
  services: ClientApplicationServices; lifetime: string; ready: boolean; activate: boolean;
}) {
  const owner = useMemo(() => createSettingsController(services), [services]);
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
  useEffect(() => { owner.revoke(); return owner.revoke; }, [owner, lifetime]);
  useEffect(() => owner.subscribeEvents(), [owner]);
  useEffect(() => { owner.setActive(activate); owner.connect(ready); if (ready && activate) void owner.load(); }, [owner, ready, activate, lifetime]);
  return { ...state, ...owner, owner, dirty: owner.dirty(), loadDetail: "", statusDetail: "" };
}
/** The root's live settings state and commands, consumed by both clients. */
export type SettingsPageController = ReturnType<typeof useSettingsPageController>;
