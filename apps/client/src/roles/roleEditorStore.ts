import type { SetStateAction } from "react";
import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientRole } from "../api/responses.generated";
import { registerResponseMedia } from "../session/protocolAdapter";
import type { PluginRoleDrafts, RoleFormState } from "./types";
import type { RolePluginAdapter } from "./rolePluginAdapter";
import { createEmptyRoleForm, createRoleFormFromRole } from "./roleFormState";
import { hostRoleDraftDirty, mergeRoleDraft, roleDraftPatch } from "./roleDraftPatch";
/** Own one current role draft without duplicating the role-list cache. */
export function createRoleEditorStore(services: ClientApplicationServices, plugins?: RolePluginAdapter) {
    let state = { roleId: "", role: null as ClientRole | null, draft: createEmptyRoleForm(), saving: false, error: "", lifetime: 0 };
    let life = 0;
    const listeners = new Set<() => void>();
    const publish = (next: typeof state) => {
        state = next;
        for (const listener of listeners)
            listener();
    };
    const form = (role: ClientRole) => createRoleFormFromRole(role, plugins?.read(role));
    function accept(role: ClientRole, submitted?: RoleFormState, pluginAck?: { id: string; submitted: PluginRoleDrafts }) {
        if (state.roleId !== role.id || !state.role) {
            return;
        }
        const previous = state.role, base = submitted ?? form(previous), draft = mergeRoleDraft(state.draft, base, form(role));
        draft.pluginSettings = plugins?.merge(state.draft.pluginSettings, previous, role, pluginAck?.submitted ?? submitted?.pluginSettings, pluginAck?.id) ?? {};
        publish({ ...state, role, draft });
    }
    function publishRole(role: ClientRole, submitted?: RoleFormState) {
        registerResponseMedia({ role }, services.resources.register);
        accept(role, submitted);
        services.sessions.setRoles(roles => roles.some(item => item.id === role.id) ? roles.map(item => item.id === role.id ? role : item) : [...roles, role]);
    }
    function observe() {
        if (!state.roleId) {
            return;
        }
        const role = services.sessions.getSnapshot().roles.find(item => item.id === state.roleId);
        if (!role) {
            clear();
            return;
        }
        if (role !== state.role) {
            accept(role);
        }
    }
    function clear() {
        life++;
        publish({ roleId: "", role: null, draft: createEmptyRoleForm(), saving: false, error: "", lifetime: state.lifetime + 1 });
    }
    function open(roleId: string) {
        if (state.roleId === roleId) {
            return;
        }
        const role = services.sessions.getSnapshot().roles.find(item => item.id === roleId);
        if (!role) {
            throw new Error("角色不存在");
        }
        life++;
        publish({ roleId, role, draft: form(role), saving: false, error: "", lifetime: state.lifetime + 1 });
    }
    async function save() {
        if (!state.role || state.saving) {
            return false;
        }
        const ticket = life, baseline = state.role, submitted = structuredClone(state.draft), update = roleDraftPatch(baseline.id, form(baseline), submitted);
        publish({ ...state, saving: true, error: "" });
        let committed = false;
        try {
            const role = plugins ? await plugins.commit(update, baseline, submitted) : (await services.request("roles.update", update)).role;
            if (ticket !== life) {
                return false;
            }
            committed = true;
            publishRole(role, submitted);
            await plugins?.afterSave({
                baseline, submitted, committed: role,
                accept: (pluginId, snapshot) => {
                    if (ticket !== life) return;
                    const current = services.sessions.getSnapshot().roles.find(item => item.id === baseline.id);
                    if (!current) return;
                    const next = { ...current, plugin_state: { ...current.plugin_state, [pluginId]: snapshot } };
                    // RPC completion retires only this plugin's submitted fields. Host
                    // drafts merge against their current baseline, not the earlier save.
                    accept(next, undefined, { id: pluginId, submitted: submitted.pluginSettings });
                    services.sessions.setRoles(roles => roles.map(item => item.id === next.id ? next : item));
                },
            });
            return ticket === life;
        }
        catch (error) {
            if (ticket === life) {
                publish({ ...state, error: (committed ? "角色已保存，插件后续处理失败：" : "角色保存失败：") + errorMessage(error) });
            }
            return false;
        }
        finally {
            if (ticket === life) {
                publish({ ...state, saving: false });
            }
        }
    }
    return { getSnapshot: () => state, subscribe(listener: () => void) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        }, observe, open, clear, accept: publishRole, save,
        dirty: () => Boolean(state.role && (hostRoleDraftDirty(form(state.role), state.draft) || plugins?.dirty(state.draft.pluginSettings, state.role))),
        update(next: SetStateAction<RoleFormState>) {
            publish({ ...state, draft: typeof next === "function" ? next(state.draft) : next });
        },
        reset() {
            if (state.saving) {
                throw new Error("正在保存角色");
            }
            if (state.role) {
                publish({ ...state, draft: form(state.role), error: "" });
            }
        },
    };
}
