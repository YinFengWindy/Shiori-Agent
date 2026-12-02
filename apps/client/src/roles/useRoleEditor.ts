import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ActiveClientEditor } from "../navigation/clientLeaveGuard";
import type { RolePluginAdapter } from "./rolePluginAdapter";
import { createRoleEditorStore } from "./roleEditorStore";
/** Root-owned edit session; shells call open only after the whole navigation intent is allowed. */
export function useRoleEditor({ services, lifetime, plugins }: {
    services: ClientApplicationServices;
    lifetime: string;
    plugins?: RolePluginAdapter;
}) {
    const owner = useMemo(() => createRoleEditorStore(services, plugins), [services, plugins]);
    const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
    useEffect(() => {
        owner.clear();
        return () => owner.clear();
    }, [owner, lifetime]);
    useEffect(() => services.sessions.subscribe(owner.observe), [services, owner]);
    const dirty = owner.dirty();
    const navigationEditor: ActiveClientEditor | null = state.role ? { key: `role:${state.roleId}:edit`, lifetime: state.lifetime, label: state.role.name, dirty, discard: owner.reset } : null;
    return { ...state, dirty, navigationEditor, open: owner.open, clear: owner.clear, updateForm: owner.update, reset: owner.reset, save: owner.save, accept: owner.accept };
}
/** Shared root edit session consumed by both shell wrappers. */
export type RoleEditorController = ReturnType<typeof useRoleEditor>;
