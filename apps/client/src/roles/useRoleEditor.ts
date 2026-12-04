import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import { createRoleEditorSource } from "./roleEditorSources";
import type { RolePluginAdapter } from "./rolePluginAdapter";
import { createRoleEditorStore } from "./roleEditorStore";
/** Root-owned edit session; shells call open only after the whole navigation intent is allowed. */
export function useRoleEditor({ services, lifetime, plugins }: {
    services: ClientApplicationServices;
    lifetime: string;
    plugins?: RolePluginAdapter;
}) {
    const owner = useMemo(() => createRoleEditorStore(services, plugins), [services, plugins]);
    const editorSource = useMemo(() => createRoleEditorSource(owner), [owner]);
    const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
    useEffect(() => {
        owner.clear();
        return () => owner.clear();
    }, [owner, lifetime]);
    useEffect(() => services.sessions.subscribe(owner.observe), [services, owner]);
    const dirty = owner.dirty();
    const navigationEditor = editorSource.getSnapshot()[0] ?? null;
    return { ...state, dirty, editorSource, navigationEditor, open: owner.open, clear: owner.clear, updateForm: owner.update, reset: owner.reset, save: owner.save, accept: owner.accept };
}
/** Shared root edit session consumed by both shell wrappers. */
export type RoleEditorController = ReturnType<typeof useRoleEditor>;
