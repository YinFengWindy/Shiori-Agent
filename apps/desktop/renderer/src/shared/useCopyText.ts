import { useCopyText as useSharedCopyText } from "../../../../client/src/shared/useCopyText";
import { mascotFeedback } from "./mascot/mascotFeedback";
export { copiedResetMs } from "../../../../client/src/shared/useCopyText";

/** Existing desktop callers use local feedback without installing a chat host. */
export function useCopyText() {
  return useSharedCopyText(mascotFeedback.error);
}
