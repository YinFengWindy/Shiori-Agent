import { mascotFeedback } from "../shared/mascot/mascotFeedback";
import { toFileUrl } from "../shared/format";
import type { ClientHost } from "../../../../client/src/platform/ClientHost";

/** Trusted local primitives; the shared chat never reads the desktop global itself. */
export const desktopClientHost: ClientHost = {
  assetUrl: toFileUrl,
  mediaInfo: () => undefined,
  pickImages: () => window.miraDesktop.pickChatAttachments({ multiple: true }),
  importImages: files => window.miraDesktop.importChatImages(files),
  openExternal: url => window.miraDesktop.openExternal(url),
  reportError: message => mascotFeedback.error(message),
};
