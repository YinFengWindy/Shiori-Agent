import React, { createContext, useContext, type ReactNode } from "react";

/** One authorized resource's display data. */
export type ClientMedia = {
  url: string;
  mime_type: string;
  name: string;
  kind: string;
};

/** Device operations supplied by the shell; never an arbitrary IPC interface. */
export type ClientHost = {
  assetUrl: (reference: string) => string;
  mediaInfo: (reference: string) => ClientMedia | undefined;
  pickImages: () => Promise<string[]>;
  importImages: (files: File[]) => Promise<string[]>;
  openExternal: (url: string) => Promise<unknown>;
  reportError: (message: string) => void;
  /** Authentication namespace; local desktop drafts retain their existing keys. */
  draftScope?: string;
  /** Native keyboard Enter sends by default; a touch keyboard inserts a newline. */
  enterToSend?: boolean;
  selectImages?: () => Promise<File[]>;
  prepareImage?: (file: File, signal: AbortSignal) => Promise<string>;
  isAuthorized?: () => boolean;
  registerOverlay?: (dismiss: () => void) => () => void;
  refreshMedia?: () => Promise<void>;
  discardImages?: (references: string[]) => Promise<void>;
};

const HostContext = createContext<ClientHost | null>(null);

/** Install the host for one independently authorized client. */
export function ClientHostProvider({ host, children }: { host: ClientHost; children: ReactNode }) {
  return <HostContext.Provider value={host}>{children}</HostContext.Provider>;
}

/** Read explicitly installed device operations. */
export function useClientHost(): ClientHost {
  const host = useContext(HostContext);
  if (!host) throw new Error("ClientHostProvider is required");
  return host;
}
