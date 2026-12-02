import { useState, useRef } from "react";
import { errorMessage, useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientHost } from "../platform/ClientHost";
import type { ClientRequestMap } from "../api/requests.generated";
import type { RoleEditorController } from "./useRoleEditor";
import { roleValueEqual } from "./roleDraftPatch";
/** Asset mutations share the editor baseline, preserving unsaved profile fields. */
export function useRoleAssets({ services, host, editor }: {
    services: ClientApplicationServices;
    host: ClientHost;
    editor: RoleEditorController;
}) {
    const [operation, setOperation] = useState({ key: "", saving: false, error: "" });
    const latest = useLatestRef(editor);
    const pending = useRef<{
        key: string;
        token: symbol;
    } | null>(null);
    const key = `${editor.roleId}:${editor.lifetime}`, saving = operation.key === key && operation.saving, error = operation.key === key ? operation.error : "";
    async function run(work: (roleId: string, current: () => boolean) => Promise<import("../api/responses.generated").ClientRole>) {
        const { roleId, lifetime } = latest.current;
        if (!roleId || pending.current?.key === key) {
            return false;
        }
        const token = Symbol(), generation = services.resources.generation;
        const current = () => latest.current.roleId === roleId && latest.current.lifetime === lifetime && pending.current?.token === token && generation === services.resources.generation;
        pending.current = { key, token };
        setOperation({ key, saving: true, error: "" });
        try {
            const role = await work(roleId, current);
            if (!current()) {
                return false;
            }
            latest.current.accept(role);
            return true;
        }
        catch (failure) {
            if (latest.current.roleId === roleId && latest.current.lifetime === lifetime) {
                setOperation({ key, saving: false, error: errorMessage(failure) });
            }
            return false;
        }
        finally {
            if (pending.current?.token === token) {
                pending.current = null;
                setOperation(previous => previous.key === key ? { ...previous, saving: false } : previous);
            }
        }
    }
    function update(patch: Omit<ClientRequestMap["roles.assets.update"], "role_id">) {
        return run(async (roleId) => (await services.request("roles.assets.update", { role_id: roleId, ...patch })).role);
    }
    function organize(categories: ClientRequestMap["roles.assets.update"]["asset_categories"], bindings: Record<string, string>, removed: string[] = []) {
        const previous = latest.current.role;
        const before = previous?.asset_category_bindings ?? {};
        const changedBindings: Record<string, string | null> = {};
        for (const assetKey of new Set([...Object.keys(before), ...Object.keys(bindings)])) {
            if (before[assetKey] !== bindings[assetKey]) {
                changedBindings[assetKey] = bindings[assetKey] ?? null;
            }
        }
        // The view submits its rendered organization; only its edits belong in
        // the backend's key patch, so another client's moves remain untouched.
        return update({
            ...(!roleValueEqual(categories, previous?.asset_categories) ? { asset_categories: categories } : {}),
            ...(Object.keys(changedBindings).length ? { asset_category_bindings: changedBindings } : {}),
            ...(removed.length ? { removed_asset_keys: removed } : {}),
        });
    }
    async function pick(categoryId: string) {
        return run(async (roleId, current) => {
            const generation = services.resources.generation;
            const original = latest.current.role;
            if (!original) {
                throw new Error("角色已关闭");
            }
            const selected = await host.selectFiles("role_asset"), prepared: string[] = [];
            let saved: import("../api/responses.generated").ClientRole | null = null;
            let failure: unknown;
            try {
                for (const selection of selected) {
                    if (!current()) {
                        throw new Error("角色或连接已改变");
                    }
                    const item = await host.prepareFile(selection, { purpose: "role_asset", roleId }, new AbortController().signal);
                    host.registerAttachment(item);
                    prepared.push(item.attachment_id);
                }
                if (prepared.length) {
                    if (!current()) {
                        throw new Error("角色或连接已改变");
                    }
                    saved = (await services.request("roles.assets.add", { role_id: roleId, category_id: categoryId, source: { kind: "prepared", attachment_ids: prepared } })).role;
                }
            }
            catch (error) {
                failure = error;
            }
            finally {
                selected.forEach(host.releaseSelection);
            }
            if (prepared.length && generation === services.resources.generation) {
                try {
                    await host.discardAttachments(prepared);
                }
                catch (error) {
                    if (saved && current()) {
                        latest.current.accept(saved);
                    }
                    if (failure) {
                        throw new AggregateError([failure, error], "素材操作及临时资源清理失败", { cause: error });
                    }
                    throw new Error(`${saved ? "素材已添加，临时资源清理失败：" : "临时资源清理失败："}${errorMessage(error)}`, { cause: error });
                }
            }
            if (failure) {
                throw failure;
            }
            return saved ?? original;
        });
    }
    return { saving, error, pick, update, organize, remove: (assetKey: string) => update({ removed_asset_keys: [assetKey] }),
        select: (selection: {
            avatarAsset?: string;
            chatBackground?: string;
            moodIllustrationBindings?: Record<string, string>;
        }) => {
            const patch: Omit<ClientRequestMap["roles.assets.update"], "role_id"> = {};
            if ("avatarAsset" in selection) {
                patch.avatar_asset_key = selection.avatarAsset || null;
            }
            if ("chatBackground" in selection) {
                patch.chat_background_asset_key = selection.chatBackground || null;
            }
            if (selection.moodIllustrationBindings) {
                const before = latest.current.role?.runtime_config.mood_illustration_bindings;
                const current = typeof before === "object" && before !== null ? before : {};
                const bindings: Record<string, string | null> = {};
                for (const key of new Set([...Object.keys(current), ...Object.keys(selection.moodIllustrationBindings)]))
                    if (Reflect.get(current, key) !== selection.moodIllustrationBindings[key]) {
                        bindings[key] = selection.moodIllustrationBindings[key] ?? null;
                    }
                patch.runtime_patch = { mood_illustration_bindings: bindings };
            }
            return update(patch);
        } };
}
