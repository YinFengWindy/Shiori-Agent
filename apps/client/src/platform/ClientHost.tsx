import React from "react";
import { createContext, useContext, type ReactNode } from "react";
/** One authorized resource's display data. Identifiers are not filesystem paths on Web. */
export type ClientMedia = {
    url: string;
    mime_type: string;
    name: string;
    kind: string;
};
/** Only device operations needed by shared chat, never arbitrary IPC. */
export type ClientHost = {
    assetUrl: (reference: string) => string;
    mediaInfo: (reference: string) => ClientMedia | undefined;
    pickImages: () => Promise<string[]>;
    importImages: (files: File[]) => Promise<string[]>;
    openExternal: (url: string) => Promise<unknown>;
    reportError: (message: string) => void;
};
const HostContext = createContext<ClientHost | null>(null);
/** The shell supplies the device operations for this client instance. */
export function ClientHostProvider({ host, children }: {
    host: ClientHost;
    children: ReactNode;
}) { return <HostContext.Provider value={host}>{children}</HostContext.Provider>; }
/** Read the explicitly installed device host. */
export function useClientHost(): ClientHost { const host = useContext(HostContext); if (!host)
    throw new Error("ClientHostProvider is required"); return host; }
