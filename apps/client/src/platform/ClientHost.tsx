import React, { createContext, useContext, type ReactNode } from "react";

import type { ClientResource, ClientFilePolicy, ClientPreparedAttachment, ClientFileContext, ClientResourceSaveResult } from "../api/responses.generated";

/** A device-owned selection handle. File bytes and native paths stay in its adapter. */
export type ClientFileSelection = { id: string; name: string; size: number; mime_type: string; previewUrl: string | null };
/** Purpose and role captured when a file enters its owning draft. */
export type { ClientFileContext, ClientResourceSaveResult } from "../api/responses.generated";

/** Device operations supplied by the shell; never an arbitrary IPC interface. */
export type ClientHost = {
  /** The main desktop settings editor can read the raw field for one snapshot and registration. */
  readModelCredential?(request: import("../api/responses.generated").ModelCredentialReadLocal): Promise<string>;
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
  /** Device save outcome; browser download dispatch does not prove a disk write. */
  saveResource(reference: string): Promise<ClientResourceSaveResult>;
  openResource(reference: string): Promise<void>;
  openExternal(url: string): Promise<unknown>;
  reportError(message: string): void;
  draftScope?: string;
  enterToSend?: boolean;
  isAuthorized?: () => boolean;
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
