import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientHost } from "../platform/ClientHost";
import type { ActiveClientEditor } from "../navigation/clientLeaveGuard";
import { createRoleCreationStore } from "./roleCreationStore";
import { selectRoleCreateState } from "./roleCreateSelectors";
/** Keep the same creation draft alive across regular and onboarding layouts. */
export function useRoleCreation({ services, host, lifetime }: {
    services: ClientApplicationServices;
    host: ClientHost;
    lifetime: string;
}) {
    const owner = useMemo(() => createRoleCreationStore(services, host), [services, host]);
    const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
    useEffect(() => {
        owner.revoke();
        return () => owner.revoke();
    }, [owner, lifetime]);
    const dirty = state.status !== "created" && (selectRoleCreateState(state.form, state.imported).formDirty || state.status === "unknown");
    const navigationEditor: ActiveClientEditor = { key: `role:${state.targetId}:create`, lifetime: 0, label: state.form.name || "新角色", dirty, discard: owner.discard };
    return { ...state, dirty, navigationEditor, updateForm: owner.updateForm, pickAvatar: owner.pickAvatar, clearAvatar: owner.clearAvatar, previewRoleCard: owner.previewRoleCard, cancelRoleCardImport: owner.cancelRoleCardImport, reset: owner.reset, completeHandoff: owner.completeHandoff, submit: owner.submit, reconcile: owner.reconcile };
}
/** Creation contract consumed by Windows, Web, and onboarding. */
export type RoleCreationController = ReturnType<typeof useRoleCreation>;
