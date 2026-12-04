import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientHost } from "../platform/ClientHost";
import { createRoleCreationSource } from "./roleEditorSources";
import { createRoleCreationStore } from "./roleCreationStore";
import { selectRoleCreateState } from "./roleCreateSelectors";
/** Keep the same creation draft alive across regular and onboarding layouts. */
export function useRoleCreation({ services, host, lifetime }: {
    services: ClientApplicationServices;
    host: ClientHost;
    lifetime: string;
}) {
    const owner = useMemo(() => createRoleCreationStore(services, host), [services, host]);
    const editorSource = useMemo(() => createRoleCreationSource(owner), [owner]);
    const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
    useEffect(() => {
        owner.revoke();
        return () => owner.revoke();
    }, [owner, lifetime]);
    const dirty = state.status !== "created" && (selectRoleCreateState(state.form, state.imported).formDirty || state.status === "unknown");
    const navigationEditor = editorSource.getSnapshot()[0];
    return { ...state, dirty, editorSource, navigationEditor, updateForm: owner.updateForm, pickAvatar: owner.pickAvatar, clearAvatar: owner.clearAvatar, previewRoleCard: owner.previewRoleCard, cancelRoleCardImport: owner.cancelRoleCardImport, reset: owner.reset, completeHandoff: owner.completeHandoff, submit: owner.submit, reconcile: owner.reconcile };
}
/** Creation contract consumed by Windows, Web, and onboarding. */
export type RoleCreationController = ReturnType<typeof useRoleCreation>;
