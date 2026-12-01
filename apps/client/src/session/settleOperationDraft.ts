import { getChatDraft, updateChatDraft } from "../chat/chatDraftStore";
import type { PendingOperation } from "./types";

/** Remove a restored submitted draft only if the user has not replaced its content. */
export function settleOperationDraft(key: string | null, operation: PendingOperation): void {
  const current = getChatDraft(key), sent = operation.request;
  if (current.content !== sent.content || JSON.stringify(current.replyTarget) !== JSON.stringify(sent.replyTarget)) return;
  if (!sent.attachments.every(reference => current.attachments.includes(reference))) return;
  updateChatDraft(key, draft => draft !== current ? draft : {
    content: "", replyTarget: null,
    attachments: draft.attachments.filter(reference => !sent.attachments.includes(reference)),
  });
}
