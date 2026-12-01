import { mascotFeedback } from "../shared/mascot/mascotFeedback";
import type { ClientHost } from "../../../../client/src/platform/ClientHost";
/** Existing trusted desktop primitives supplied only to the local renderer. */
export const desktopClientHost: ClientHost = {
    assetUrl: (reference) => window.miraDesktop.localAssetUrl(reference),
    mediaInfo: () => undefined,
    pickImages: () => window.miraDesktop.pickChatAttachments({ multiple: true }),
    importImages: (files) => window.miraDesktop.importChatImages(files),
    openExternal: (url) => window.miraDesktop.openExternal(url),
    reportError: (message) => mascotFeedback.error(message),
};
