import type { ClientRole } from "../api/responses.generated";
import type { ClientRequestMap } from "../api/requests.generated";
import type { PluginRoleDrafts, RoleFormState } from "./types";
/** Existing desktop extensions own their storage and effects; core editing stays shared. */
export type RolePluginAdapter = {
    read(role: ClientRole): PluginRoleDrafts;
    dirty(draft: PluginRoleDrafts, role: ClientRole): boolean;
    merge(current: PluginRoleDrafts, previous: ClientRole, next: ClientRole, submitted?: PluginRoleDrafts, committedPluginId?: string): PluginRoleDrafts;
    commit(update: ClientRequestMap["roles.update"], baseline: ClientRole, submitted: RoleFormState): Promise<ClientRole>;
    afterSave(args: {
        baseline: ClientRole;
        submitted: RoleFormState;
        committed: ClientRole;
        /** Acknowledge only this RPC's canonical plugin state, never its captured host role. */
        accept(pluginId: string, snapshot: ClientRole["plugin_state"][string]): void;
    }): Promise<void>;
};
