import React, { createContext, useContext, type ReactNode } from "react";

import type { ClientResource, ClientFilePolicy, ClientPreparedAttachment } from "../api/responses.generated";

/** A device-owned selection handle. File bytes and native paths stay in its adapter. */
export type ClientFileSelection = { id: string; name: string; size: number; mime_type: string; previewUrl: string | null };
/** Purpose and role captured when a file enters its owning draft. */
export type ClientFileContext = { purpose: ClientFilePolicy["purpose"]; roleId: string | null };

/** Device operations supplied by the shell; never an arbitrary IPC interface. */
export type ClientHost = {
  assetUrl(reference: string): string;
  mediaInfo(reference: string): ClientResource | undefined;
  subscribeResources(listener: () => void): () => void;
  resourceSnapshot(): number;
  filePolicy(purpose: ClientFilePolicy["purpose"]): Promise<ClientFilePolicy>;
  selectFiles(purpose: ClientFilePolicy["purpose"]): Promise<ClientFileSelection[]>;
  importFiles(files: File[], purpose: ClientFilePolicy["purpose"]): Promise<ClientFileSelection[]>;
  prepareFile(selection: ClientFileSelection, context: ClientFileContext, signal: AbortSignal): Promise<ClientPreparedAttachment>;
  releaseSelection(selection: ClientFileSelection): void;
  registerAttachment(attachment: ClientPreparedAttachment): void;
  discardAttachments(ids: string[]): Promise<void>;
  describeAttachments(ids: string[]): Promise<void>;
  /** Native: saved; browser: download requested. False means the device cancelled. */
  saveResource(reference: string): Promise<boolean>;
  openResource(reference: string): Promise<void>;
  openExternal(url: string): Promise<unknown>;
  reportError(message: string): void;
  draftScope?: string;
  enterToSend?: boolean;
  isAuthorized?: () => boolean;
  registerOverlay?: (dismiss: () => void) => () => void;
  refreshMedia?: (references?: string[]) => Promise<void>;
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
