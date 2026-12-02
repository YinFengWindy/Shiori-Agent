import type { ClientMediaItem, ClientPreparedAttachment } from "../api/responses.generated";
import { isClientModel } from "../api/clientDecoder";
import { ClientApiError } from "../api/clientApi";

/** The upload response uses its generated model without inventing an RPC envelope. */
export function decodePreparedAttachment(value: unknown): ClientPreparedAttachment {
  if (!isPreparedAttachment(value)) throw new ClientApiError("附件准备响应无效", "invalid_response");
  return value;
}
function isPreparedAttachment(value: unknown): value is ClientPreparedAttachment { return isClientModel("ClientPreparedAttachment", value); }
function isMediaItem(value: unknown): value is ClientMediaItem { return isClientModel("ClientMediaItem", value); }
/** SDK-compatible messages may carry this host-owned formal extension. */
export function messageMediaItems(message: object): ClientMediaItem[] {
  if (!("media_items" in message)) return [];
  const items = message.media_items;
  if (!Array.isArray(items) || !items.every(isMediaItem)) throw new ClientApiError("消息资源描述无效", "invalid_response");
  return items;
}
