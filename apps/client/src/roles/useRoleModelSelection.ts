import { useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { errorMessage, useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientRole, ClientResponseMap } from "../api/responses.generated";
import type { RoleRuntimePatch } from "../api/requests.generated";
import { registerResponseMedia } from "../session/protocolAdapter";
/** Model-menu changes preserve the existing four model/effort operations. */
export type RoleModelSelectionChange = "dialogue" | "visual" | "dialogueEffort" | "visualEffort";
type ModelOptions = ClientResponseMap["roles.modelOptions"]["registrations"];
type Effort = ModelOptions[number]["effort"];
/** Actual reasoning levels supported by the backend. */
export const modelEffortOptions = [{ value: "none", label: "无" }, { value: "low", label: "低" }, { value: "high", label: "高" }, { value: "max", label: "最大" }];
function effort(value: unknown, fallback: Effort): Effort {
    return value === "none" || value === "low" || value === "high" || value === "max" ? value : fallback;
}
/** Missing role effort follows the selected registration's existing default. */
export function selectionFromRole(role: ClientRole, registrations: ModelOptions) {
    const config = role.runtime_config;
    const dialogueId = String(config.dialogue_model_registration_id ?? "");
    const visualId = String(config.visual_model_registration_id ?? "");
    const dialogue = registrations.find(item => item.id === dialogueId);
    const visual = registrations.find(item => item.id === visualId) ?? dialogue;
    return { dialogueId, visualId, dialogueEffort: effort(config.dialogue_model_effort, dialogue?.effort ?? "none"), visualEffort: effort(config.visual_model_effort, visual?.effort ?? "none") };
}
/** Shared immediate binding, reading the sole role cache and safe model catalog. */
export function useRoleModelSelection({ services, roleId, ready }: {
    services: ClientApplicationServices;
    roleId: string;
    ready: boolean;
}) {
    const state = useSyncExternalStore(services.sessions.subscribe, services.sessions.getSnapshot, services.sessions.getSnapshot);
    const owner = useMemo(() => ({ scope: state.scope, roleId, ready, services }), [state.scope, roleId, ready, services]);
    const current = useLatestRef(owner);
    const [catalog, setCatalog] = useState<{
        scope: string;
        registrations: ModelOptions;
        error: string;
    }>({ scope: "", registrations: [], error: "" });
    const [operation, setOperation] = useState<{
        owner: typeof owner | null;
        saving: boolean;
        error: string;
    }>({ owner: null, saving: false, error: "" });
    const pending = useRef<{
        owner: typeof owner;
        token: symbol;
    } | null>(null);
    const [reads] = useState(() => {
        let version = 0;
        return { begin() { const ticket = ++version; return () => version === ticket; }, invalidate() { version++; } };
    });
    const registrations = catalog.scope === state.scope ? catalog.registrations : [];
    const saving = operation.owner === owner && operation.saving;
    const error = operation.owner === owner && operation.error ? operation.error : catalog.scope === state.scope ? catalog.error : "";
    const role = state.roles.find(item => item.id === roleId);
    const selection = role ? selectionFromRole(role, registrations) : null;
    async function loadCatalog(refreshRoles: boolean) {
        if (!owner.ready || !owner.roleId)
            return;
        const ownsRead = reads.begin(), resourceGeneration = services.resources.generation;
        try {
            const [result, roles] = await Promise.all([
                services.request("roles.modelOptions", {}),
                refreshRoles ? services.sessions.refreshRoles() : Promise.resolve(state.roles),
            ]);
            if (!ownsRead() || current.current !== owner || resourceGeneration !== services.resources.generation)
                return;
            if (roles === null)
                throw new Error("角色模型读取失败");
            setCatalog({ scope: owner.scope, registrations: result.registrations, error: "" });
        }
        catch (failure) {
            if (ownsRead() && current.current === owner && resourceGeneration === services.resources.generation)
                setCatalog(previous => ({ ...previous, scope: owner.scope, registrations:previous.scope===owner.scope?previous.registrations:[], error: errorMessage(failure) }));
        }
    }
    function reload() { return loadCatalog(true); }
    const refreshOnEntry = useEffectEvent(() => { void reload(); });
    const refreshCatalog = useEffectEvent(() => { void loadCatalog(false); });
    useEffect(() => { refreshOnEntry(); return reads.invalidate; }, [owner, services, reads]);
    useEffect(() => {
        let scheduled = false, subscribed = true, connected = true;
        const unsubscribe = services.subscribeEvents(notification => {
            if (notification.type === "disconnected" || notification.type === "revoked") {
                connected = false;
                reads.invalidate();
                pending.current = null;
                setCatalog({ scope: "", registrations: [], error: "" });
                setOperation({ owner: null, saving: false, error: "" });
            } else if (notification.type === "resync" || notification.event.method === "runtime.applied") {
                if (notification.type === "resync" && notification.reason === "connection") connected = true;
                if (scheduled) return;
                scheduled = true;
                // A gap and its admitted event share one catalog read. The session
                // owner already refreshes roles for these notifications.
                queueMicrotask(() => {
                    scheduled = false;
                    if (subscribed && connected) refreshCatalog();
                });
            }
        });
        return () => { subscribed = false; unsubscribe(); };
    }, [services, reads]);
    async function update(kind: RoleModelSelectionChange, value: string) {
        if (!ready || !role || pending.current?.owner === owner)
            return false;
        const id = role.id, token = Symbol(), resourceGeneration = services.resources.generation;
        pending.current = { owner, token };
        const finishContextUpdate = services.context.beginModelUpdate(id);
        const patch: RoleRuntimePatch = {};
        if (kind === "dialogue")
            patch.dialogue_model_registration_id = value;
        else if (kind === "visual")
            patch.visual_model_registration_id = value;
        else if (kind === "dialogueEffort")
            patch.dialogue_model_effort = effort(value, "none");
        else
            patch.visual_model_effort = effort(value, "none");
        const ownsAction = () => current.current === owner && pending.current?.token === token && services.resources.generation === resourceGeneration;
        setOperation({ owner, saving: true, error: "" });
        try {
            const result = await services.request("roles.update", { role_id: id, runtime_patch: patch });
            if (!ownsAction())
                return false;
            registerResponseMedia(result, services.resources.register);
            services.sessions.setRoles(roles => roles.map(item => item.id === id ? result.role : item));
            return true;
        }
        catch (failure) {
            if (ownsAction())
                setOperation({ owner, saving: false, error: errorMessage(failure) });
            return false;
        }
        finally {
            finishContextUpdate();
            if (pending.current?.token === token) {
                pending.current = null;
                setOperation(previous => previous.owner === owner ? { ...previous, saving: false } : previous);
            }
        }
    }
    return { registrations, selection, error, saving, reload, update };
}
