import {extractChatPreviewText} from "../../../src/shared/chatPreviewText";
import {previewFromRoleLastMessage as fromRole,previewFromSessionMessages as fromSession} from "../../../../client/src/roles/roleChatPreview";
export {formatChatListTime,chatListDayLabel,type RoleChatPreview} from "../../../../client/src/roles/roleChatPreview";
export const previewFromRoleLastMessage=(role:Parameters<typeof fromRole>[0])=>fromRole(role,extractChatPreviewText);
export const previewFromSessionMessages=(messages:Parameters<typeof fromSession>[0])=>fromSession(messages,extractChatPreviewText);
