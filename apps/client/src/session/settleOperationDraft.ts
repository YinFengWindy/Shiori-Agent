import { settleChatDraftSubmission } from "../chat/chatDraftStore";
import type { PendingOperation } from "./types";

/** Receipt identity settles draft ownership; equal text never identifies an edit. */
export function settleOperationDraft(key: string | null, operation: PendingOperation): void {
  settleChatDraftSubmission(key, operation.draftSubmissionId);
}
