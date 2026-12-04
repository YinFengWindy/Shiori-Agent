import { buildRoleCreationRequest } from "./roleCreation";
import type { SetStateAction } from "react";
import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientHost } from "../platform/ClientHost";
import { isUncertainClientError } from "../api/clientApi";
import type { ClientRole } from "../api/responses.generated";
import { registerResponseMedia } from "../session/protocolAdapter";
import type { NewRoleFormState } from "./types";
import { createEmptyNewRoleForm } from "./roleFormState";
import { idleRoleCardImport } from "./roleCardImportState";
import { hasUnselectedEmotions } from "./roleCardImportSelectors";
/** Stable create identity and prepared-file lifecycle shared with onboarding. */
export function createRoleCreationStore(services: ClientApplicationServices, host: ClientHost) {
    const listeners = new Set<() => void>();
    let life = 0;
    let pending = false;
    let cancellation: Promise<boolean> | undefined;
    const fresh = () => ({ targetId: `role-${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`, form: createEmptyNewRoleForm(), imported: idleRoleCardImport, creating: false, preparing: false, status: "editing" as "editing" | "unknown" | "created", error: "", createdRole: null as ClientRole | null });
    let state = fresh();
    const attachments = new Set<string>();
    const publish = (next: typeof state) => {
        state = next;
        for (const listener of listeners)
            listener();
    };
    function captureDraft() {
        const ticket = life, targetId = state.targetId, generation = services.resources.generation;
        return () => ticket === life && targetId === state.targetId && generation === services.resources.generation;
    }
    async function discard(ids: string[], current = captureDraft()) {
        if (!current()) return false;
        if (!ids.length) {
            return true;
        }
        await host.discardAttachments(ids);
        if (!current()) return false;
        ids.forEach(id => attachments.delete(id));
        return true;
    }
    async function cancelImport() {
        if (cancellation) {
            return cancellation;
        }
        if (state.creating || state.status === "unknown") {
            throw new Error("请先确认角色创建结果");
        }
        const { preview, source } = state.imported;
        const current = captureDraft();
        const work = (async () => {
            if (preview) {
                await services.request("roles.cardImport.cancel", { import_id: preview.import_id });
            }
            else if (source) {
                await services.request("roles.cardImport.cancel", { attachment_id: source });
            }
            if (!current()) return false;
            if (source && attachments.has(source)) {
                if (!await discard([source], current)) return false;
            }
            if (!current()) return false;
            publish({ ...state, imported: idleRoleCardImport, form: { ...state.form, importId: undefined, emotionSelections: undefined } });
            return true;
        })();
        cancellation = work;
        try {
            return await work;
        }
        finally {
            if (cancellation === work) {
                cancellation = undefined;
            }
        }
    }
    async function userAction(work: () => Promise<void | boolean>) {
        const current = captureDraft();
        publish({...state,error:""});
        try {
            const result = await work();
            return result ?? current();
        }
        catch (error) {
            if (current()) {
                publish({ ...state, error: errorMessage(error) });
            }
            return false;
        }
    }
    async function reset(keepIdentity = false) {
        if (pending || state.creating || state.status === "unknown") {
            throw new Error("当前操作尚未完成");
        }
        const current = captureDraft(), ticket = life, targetId = state.targetId, prepared = [...attachments];
        pending = true;
        try {
            if (!await cancelImport() || !current()) return false;
            if (!await discard(prepared.filter(id => attachments.has(id)), current) || !current()) return false;
            pending = false;
            life++;
            const next = fresh();
            if (keepIdentity) next.targetId = targetId;
            publish(next);
            return true;
        } finally {
            if (ticket === life) pending = false;
        }
    }
    /** Retire only the completed target handed to the destination successfully. */
    async function completeHandoff(targetId: string): Promise<boolean> {
        if (state.targetId !== targetId || state.status !== "created" || state.createdRole?.id !== targetId) return false;
        return userAction(() => reset());
    }
    async function prepare(purpose: "role_asset" | "role_card") {
        const ticket = life, targetId = state.targetId, generation = services.resources.generation;
        const selected = await host.selectFiles(purpose);
        if (!selected.length) {
            return null;
        }
        try {
            if (ticket !== life) {
                return null;
            }
            const item = await host.prepareFile(selected[0], purpose === "role_card" ? { purpose } : { purpose, roleDraftId: targetId }, new AbortController().signal);
            if (ticket !== life) {
                if (generation === services.resources.generation) {
                    await host.discardAttachments([item.attachment_id]);
                }
                return null;
            }
            attachments.add(item.attachment_id);
            host.registerAttachment(item);
            return item;
        }
        finally {
            selected.forEach(host.releaseSelection);
        }
    }
    async function pickAvatar() {
        if (pending || state.creating || state.status !== "editing") {
            return false;
        }
        pending = true;
        const ticket = life;
        let adopted = false;
        publish({ ...state, preparing: true, error: "" });
        try {
            const item = await prepare("role_asset");
            if (!item) {
                return false;
            }
            if (ticket !== life) {
                await discard([item.attachment_id]);
                return false;
            }
            const old = state.form.avatarSource;
            adopted = true;
            publish({ ...state, form: { ...state.form, avatarSource: item.attachment_id } });
            if (old) {
                await discard([old]);
            }
            return true;
        }
        catch (error) {
            if (ticket === life) {
                publish({ ...state, error: errorMessage(error) });
            }
            return adopted;
        }
        finally {
            if (ticket === life) {
                pending = false;
                publish({ ...state, preparing: false });
            }
        }
    }
    async function clearAvatar() {
        if (pending || state.creating || state.status !== "editing") {
            return;
        }
        const current = captureDraft(), old = state.form.avatarSource;
        if (old) {
            if (!await discard([old], current)) return;
        }
        if (current() && state.form.avatarSource === old) {
            publish({ ...state, form: { ...state.form, avatarSource: "" } });
        }
    }
    async function previewRoleCard() {
        if (pending || state.creating || state.status !== "editing") {
            return;
        }
        pending = true;
        const ticket = life, generation = services.resources.generation;
        publish({ ...state, preparing: true, error: "" });
        try {
            // An explicit retry keeps the upload identity when its first preview reply was lost.
            let source = state.imported.preview ? "" : state.imported.source;
            if (!source) {
                await cancelImport();
                if (ticket !== life) {
                    return;
                }
                const item = await prepare("role_card");
                if (!item) {
                    return;
                }
                source = item.attachment_id;
            }
            if (ticket !== life) {
                return;
            }
            publish({ ...state, imported: { status: "previewing", preview: null, source } });
            const preview = await services.request("roles.cardImport.preview", { attachment_id: source });
            if (ticket !== life) {
                if (generation === services.resources.generation) {
                    await services.request("roles.cardImport.cancel", { import_id: preview.import_id });
                    await discard([source]);
                }
                return;
            }
            registerResponseMedia(preview, services.resources.register);
            const form: NewRoleFormState = { ...createEmptyNewRoleForm(), importId: preview.import_id, name: preview.name, description: preview.description, systemPrompt: preview.system_prompt, profile: preview.profile, emotionSelections: {} };
            publish({ ...state, form, imported: { status: "ready", preview, source } });
        }
        catch (error) {
            if (ticket === life) {
                publish({ ...state, error: errorMessage(error), imported: { ...state.imported, status: "idle" } });
            }
        }
        finally {
            if (ticket === life) {
                pending = false;
                publish({ ...state, preparing: false });
            }
        }
    }
    function accept(role: ClientRole) {
        registerResponseMedia({ role }, services.resources.register);
        services.sessions.setRoles(roles => roles.some(item => item.id === role.id) ? roles.map(item => item.id === role.id ? role : item) : [...roles, role]);
        publish({ ...state, createdRole: role, status: "created", imported: idleRoleCardImport, error: "" });
    }
    async function reconcile() {
        if (state.status !== "unknown") {
            return state.createdRole;
        }
        const ticket = life, roles = await services.sessions.refreshRoles();
        if (ticket !== life) {
            return null;
        }
        const role = roles?.find(item => item.id === state.targetId) ?? null;
        if (role) {
            accept(role);
        }
        return role;
    }
    async function submit() {
        if (pending || state.creating) {
            return null;
        }
        if (state.status === "unknown") {
            return reconcile();
        }
        if (state.createdRole) {
            return state.createdRole;
        }
        if (state.imported.source && !state.imported.preview) {
            publish({ ...state, error: "请先确认或取消角色卡导入" });
            return null;
        }
        const form = structuredClone(state.form), current = captureDraft();
        if (hasUnselectedEmotions(state.imported.preview?.assets ?? [], form.emotionSelections ?? {})) {
            publish({ ...state, error: "请选择重复的心情素材" });
            return null;
        }
        let request: ReturnType<typeof buildRoleCreationRequest>;
        try {
            request = buildRoleCreationRequest(form, state.targetId);
        }
        catch (error) {
            publish({ ...state, error: errorMessage(error) });
            return null;
        }
        publish({ ...state, creating: true, error: "" });
        try {
            const result = request.method === "roles.create" ? await services.request(request.method, request.payload) : await services.request(request.method, request.payload);
            if (!current()) {
                return null;
            }
            accept(result.role);
            try {
                await discard([...attachments], current);
            }
            catch (error) {
                if (current()) publish({ ...state, error: `角色已创建，临时资源清理失败：${errorMessage(error)}` });
            }
            return current() ? result.role : null;
        }
        catch (error) {
            if (current()) {
                publish({ ...state, status: isUncertainClientError(error) ? "unknown" : "editing", error: errorMessage(error) });
            }
            return null;
        }
        finally {
            if (current()) {
                publish({ ...state, creating: false });
            }
        }
    }
    return { getSnapshot: () => state, subscribe(listener: () => void) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        }, pickAvatar, clearAvatar: () => userAction(clearAvatar), previewRoleCard, cancelRoleCardImport: () => userAction(cancelImport), reset: () => userAction(() => reset()), discard: async () => { if (!await reset(true)) throw new Error("角色草稿已失效"); }, completeHandoff, submit, reconcile,
        updateForm(next: SetStateAction<NewRoleFormState>) {
            if (state.status !== "editing") {
                return;
            }
            publish({ ...state, form: typeof next === "function" ? next(state.form) : next });
        },
        revoke() {
            life++;
            pending = false;
            cancellation = undefined;
            attachments.clear();
            publish(fresh());
        },
    };
}
