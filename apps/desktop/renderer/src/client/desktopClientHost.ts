import { mascotFeedback } from "../shared/mascot/mascotFeedback";
import { toFileUrl } from "../shared/format";
import type { ClientHost } from "../../../../client/src/platform/ClientHost";
import { createClientResources } from "../../../../client/src/resources/clientResources";
import { createDesktopClientApi } from "./desktopClientApi";

/** One cache for this local authenticated client; URLs are delivery data only. */
export const desktopResources = createClientResources();
let resourceScope = "";
/** Switching backend identity discards the old instance's resources. */
export function identifyDesktopResources(scope: string) {
  if (resourceScope !== scope) { desktopResources.clear(); resourceScope = scope; }
}
const request = createDesktopClientApi().request;

/** Native file handles and resource delivery, with shared preparation owned by the client. */
export const desktopClientHost: ClientHost = {
  // A5.8 channel views and existing plugin SDK consumers still use granted paths.
  // Shared chat and role features register formal resource descriptors above this boundary.
  readModelCredential: request => window.miraDesktop.readModelCredential(request),
  assetUrl: reference => desktopResources.url(reference) || toFileUrl(reference),
  mediaInfo: desktopResources.get,
  subscribeResources: desktopResources.subscribe,
  resourceSnapshot: desktopResources.getSnapshot,
  filePolicy: purpose => request("files.policy", { purpose }),
  selectFiles: purpose => window.miraDesktop.clientFiles.select(purpose),
  importFiles: (files, purpose) => window.miraDesktop.clientFiles.import(files, purpose),
  prepareFile: async (selection, context, signal) => {
    if (signal.aborted) throw new DOMException("文件准备已取消", "AbortError");
    const release = () => { void window.miraDesktop.clientFiles.release(selection.id).catch(error => mascotFeedback.error(String(error))); };
    signal.addEventListener("abort", release, { once: true });
    try {
      const prepared = await window.miraDesktop.clientFiles.prepare(selection.id, context);
      if (signal.aborted) {
        await request("files.discard", { attachment_ids: [prepared.attachment_id] });
        throw new DOMException("文件准备已取消", "AbortError");
      }
      return prepared;
    } finally { signal.removeEventListener("abort", release); }
  },
  releaseSelection: selection => { void window.miraDesktop.clientFiles.release(selection.id).catch(error => mascotFeedback.error(String(error))); },
  registerAttachment: desktopResources.registerAttachment,
  describeAttachments: async ids => {
    const generation = desktopResources.generation;
    const result = await request("files.describe", { attachment_ids: ids });
    if (generation === desktopResources.generation) result.attachments.forEach(desktopResources.registerAttachment);
  },
  discardAttachments: async ids => { await request("files.discard", { attachment_ids: ids }); },
  saveResource: ref => window.miraDesktop.clientFiles.save(desktopResources.get(ref)?.id ?? ref),
  openResource: ref => window.miraDesktop.clientFiles.open(desktopResources.get(ref)?.id ?? ref),
  refreshMedia: async references => {
    const generation = desktopResources.generation;
    const refs = references?.map(ref => desktopResources.get(ref)?.id ?? ref) ?? desktopResources.ids();
    for (let index = 0; index < refs.length; index += 64) {
      const result = await request("resources.describe", { refs: refs.slice(index, index + 64) });
      if (generation !== desktopResources.generation) return;
      result.resources.forEach(desktopResources.register);
    }
  },
  openExternal: url => window.miraDesktop.openExternal(url),
  reportError: message => mascotFeedback.error(message),
};
