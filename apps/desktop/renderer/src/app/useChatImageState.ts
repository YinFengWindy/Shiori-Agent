import type { SessionPayload, SessionMessageUpdatePayload } from "@yinfengwindy/shiori-sdk";
import { applySessionMessageUpdate } from "../chat/applySessionMessageUpdate";

type UseChatImageStateArgs = {
  updateCommittedActiveSession(updater: (current: SessionPayload | null) => SessionPayload | null): void;
};

/** Adapts the existing native plugin image-action SDK to the shared session owner. */
export function useChatImageState({ updateCommittedActiveSession }: UseChatImageStateArgs) {
  function applyPluginImageUpdate(sessionKey: string, update: SessionMessageUpdatePayload): void {
    if (!update.message || update.session.key !== sessionKey) return;
    const message = update.message;
    updateCommittedActiveSession(current => applySessionMessageUpdate(current, sessionKey, update.session, message));
  }
  return { applyPluginImageUpdate };
}
