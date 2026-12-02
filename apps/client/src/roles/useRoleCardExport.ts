import { useEffect, useMemo, useSyncExternalStore } from "react";
import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientHost } from "../platform/ClientHost";
import type { RoleCardExportFormat, RoleCardExportPreview } from "./types";
/** The preview and download always refer to one immutable server snapshot. */
export type RoleCardExportState = {
    roleId: string;
    format: RoleCardExportFormat;
    preview: RoleCardExportPreview | null;
    status: "loading" | "ready" | "saving" | "error";
    error: string;
};
/** Own snapshot release and device download ordering independently of rendering. */
export function createExportOwner(services: ClientApplicationServices, host: ClientHost) {
    let state: RoleCardExportState | null = null, generation = 0, disposed = false;
    let previewGeneration=services.resources.generation;
    let previewScope=services.sessions.getSnapshot().scope;
    const listeners = new Set<() => void>();
    const publish = (next: RoleCardExportState | null) => {
        state = next;
        for (const listener of listeners)
            listener();
    };
    async function release(id: string | undefined, resourceGeneration:number) {
        if (id && resourceGeneration===services.resources.generation) {
            await services.request("roles.cardExport.release", { export_id: id });
        }
    }
    async function open(roleId: string, format: RoleCardExportFormat = "charx") {
        if (state?.status === "saving") {
            return;
        }
        const ticket = ++generation, previous = state?.preview?.export_id;
        const previousGeneration=previewGeneration;
        const resourceGeneration=services.resources.generation;
        previewGeneration=resourceGeneration;
        previewScope=services.sessions.getSnapshot().scope;
        disposed = false;
        const previousState = state;
        publish({ roleId, format, preview: null, status: "loading", error: "" });
        try {
            try {
                await release(previous,previousGeneration);
            }
            catch (error) {
                if (ticket === generation) {
                    publish(previousState ? { ...previousState, error: errorMessage(error) } : { roleId, format, preview: null, status: "error", error: errorMessage(error) });
                }
                return;
            }
            if(ticket!==generation||resourceGeneration!==services.resources.generation)return;
            const preview = await services.request("roles.cardExport.preview", { role_id: roleId, format });
            if (ticket !== generation || resourceGeneration!==services.resources.generation) {
                await release(preview.export_id,resourceGeneration);
                return;
            }
            services.resources.register(preview.resource);
            publish({ roleId, format, preview, status: "ready", error: "" });
        }
        catch (error) {
            if (ticket === generation) {
                publish({ roleId, format, preview: null, status: "error", error: errorMessage(error) });
            }
        }
    }
    async function close() {
        if (state?.status === "saving") {
            return;
        }
        const ticket = ++generation;
        try {
            await release(state?.preview?.export_id,previewGeneration);
            if (ticket === generation) {
                publish(null);
            }
        }
        catch (error) {
            if (ticket === generation && state) {
                publish({ ...state, error: errorMessage(error) });
            }
        }
    }
    async function save() {
        const snapshot = state;
        if (!snapshot?.preview || snapshot.status === "saving") {
            return;
        }
        const ticket = generation,resourceGeneration=previewGeneration;
        publish({ ...snapshot, status: "saving", error: "" });
        try {
            const result = await host.saveResource(snapshot.preview.resource.id);
            if (ticket !== generation || resourceGeneration!==services.resources.generation) {
                await release(snapshot.preview.export_id,resourceGeneration);
                if(ticket===generation)publish(null);
                return;
            }
            publish({ ...snapshot, status: "ready", error: "" });
            if (result.status === "saved" || disposed) {
                await close();
            }
        }
        catch (error) {
            if (ticket === generation && resourceGeneration===services.resources.generation) {
                publish({ ...snapshot, status: "ready", error: errorMessage(error) });
            }
            else {
                try {
                    await release(snapshot.preview.export_id,resourceGeneration);
                }
                catch (cleanup) {
                    host.reportError(errorMessage(cleanup));
                }
            }
        }
    }
    return { getSnapshot: () => previewScope===services.sessions.getSnapshot().scope?state:null, subscribe(listener: () => void) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        }, open, close, save, selectFormat: (format: RoleCardExportFormat) => {
            if (state && state.format !== format) {
                void open(state.roleId, format);
            }
        }, retry: () => {
            if (state) {
                void open(state.roleId, state.format);
            }
        }, dispose() {
            disposed = true;
            const previous = state;
            generation++;
            publish(null);
            if (previous?.status !== "saving") {
                void release(previous?.preview?.export_id,previewGeneration).catch(error => host.reportError(errorMessage(error)));
            }
        } };
}
/** Root export owner prevents closing/releasing while the device is fetching bytes. */
export function useRoleCardExport({ services, host, lifetime }: {
    services: ClientApplicationServices;
    host: ClientHost;
    lifetime: string;
}) {
    const owner = useMemo(() => createExportOwner(services, host), [services, host]);
    const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
    useEffect(() => () => owner.dispose(), [owner, lifetime]);
    return { state, open: owner.open, close: owner.close, save: owner.save, selectFormat: owner.selectFormat, retry: owner.retry };
}
