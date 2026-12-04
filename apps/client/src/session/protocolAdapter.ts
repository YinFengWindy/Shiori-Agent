import type { SessionPayload } from "@yinfengwindy/shiori-sdk";
import { ClientApiError, isUncertainClientError, type ClientRequest } from "../api/clientApi";
import type { ClientResource, ClientMessage, ClientPhoneMessage, ClientOperationResult, ClientResponseMap } from "../api/responses.generated";
import { getSessionPaginationState } from "../app/sessionMessagePagination";
import type { ChatTransport, OperationReceipt, PendingOperation } from "./types";

/** Keep typed resource descriptors beside the session without rewriting business fields. */
export function registerMessageMedia(message: ClientMessage, register?: (item: ClientResource) => void): void {
  for (const item of message.media_items ?? []) register?.(item);
}

/** External messages expose their own named media, quote and sender slots. */
export function registerPhoneMessageMedia(message: ClientPhoneMessage, register: (item: ClientResource) => void): void {
  message.media_items.forEach(register);
  message.quote?.media_items.forEach(register);
  if (message.sender_avatar_resource) register(message.sender_avatar_resource);
}

/** Register only descriptors in a successfully decoded response. */
export function registerResponseMedia(payload: ClientResponseMap[keyof ClientResponseMap], register: (item: ClientResource) => void): void {
  if ("identities" in payload) for (const identity of payload.identities) if (identity.avatar_resource) register(identity.avatar_resource);
  if ("conversations" in payload) for (const conversation of payload.conversations) if (conversation.avatar_resource) register(conversation.avatar_resource);
  if ("thread_id" in payload && "messages" in payload) payload.messages.forEach(message => registerPhoneMessageMedia(message, register));
  if ("roles" in payload) for (const role of payload.roles) {
    if (role.avatar_resource) register(role.avatar_resource);
    if (role.chat_background_resource) register(role.chat_background_resource);
    for (const item of role.illustration_resources ?? []) register(item.resource);
  }
  if ("role" in payload && typeof payload.role === "object" && payload.role) {
    const role=payload.role;
    if(role.avatar_resource)register(role.avatar_resource);
    if(role.chat_background_resource)register(role.chat_background_resource);
    for(const item of role.illustration_resources??[])register(item.resource);
  }
  if ("import_id" in payload) for(const asset of payload.assets) if(asset.preview_resource)register(asset.preview_resource);
  if ("export_id" in payload) register(payload.resource);
  if ("resources" in payload) payload.resources.forEach(register);
  if ("attachments" in payload) payload.attachments.forEach(item => register(item.resource));
  if ("around" in payload) payload.around.messages.forEach(message => registerMessageMedia(message, register));
  if ("media_items" in payload) payload.media_items.forEach(message => message.media_items.forEach(register));
  if ("page" in payload && payload.page && typeof payload.page === "object") payload.page.messages.forEach(message => registerMessageMedia(message, register));
  if ("message" in payload && payload.message && typeof payload.message !== "string") registerMessageMedia(payload.message, register);
  if ("message_payload" in payload && payload.message_payload) registerMessageMedia(payload.message_payload, register);
}

function receipt(payload: ClientOperationResult): OperationReceipt {
  return payload.found
    ? { found: true, status: payload.status, turnId: payload.turn_id, message: payload.message, summary: payload.session }
    : { found: false, status: "", turnId: "", message: null };
}

function requireSessionKey(actual: string, roleId: string): void {
  if (actual !== `role:${roleId}`) throw new ClientApiError("响应会话与请求不一致", "invalid_response");
}

/** One translation from decoded business DTOs into shared session state for every host. */
export function createChatTransport(options: {
  request: ClientRequest;
  scope(): string | Promise<string>;
}): ChatTransport<SessionPayload> {
  return {
    scope: options.scope, uncertain: isUncertainClientError,
    async sync(roleId) {
      const payload = await options.request("session.sync", { role_id: roleId });
      requireSessionKey(payload.session.key, roleId);
      return { session: { ...payload.session, messages: payload.page.messages, pagination: getSessionPaginationState(payload.page) },
        revision: payload.revision, epoch: payload.epoch,
        activeTurn: payload.active_turn ? { turnId: payload.active_turn.turn_id, cancelling: payload.active_turn.status === "cancelling" } : null,
        watermark: payload.watermark, observedWatermark: payload.observed_watermark, connectionId: payload.connection_id };
    },
    async around(roleId, messageId) {
      const payload = await options.request("session.messagesAround", { role_id: roleId, message_id: messageId });
      requireSessionKey(payload.session.key, roleId);
      requireSessionKey(payload.around.session_key, roleId);
      if (payload.role_id !== roleId || payload.around.target_message_id !== messageId || !payload.around.messages.some(message => message.id === messageId)) {
        throw new ClientApiError("定位消息与请求不一致", "invalid_response");
      }
      return payload;
    },
    async page(roleId, before, limit) {
      const payload = await options.request("session.messagesPage", { role_id: roleId, before_seq: before, limit });
      requireSessionKey(payload.session.key, roleId);
      return { page: payload.page, revision: payload.page.revision };
    },
    async send(operation: PendingOperation) {
      const { request, roleId, operationId, turnId, messageId } = operation;
      const result = await options.request("chat.send", { role_id: roleId, content: request.content, media: request.attachments,
        operation_id: operationId, turn_id: turnId, client_message_id: messageId,
        ...(request.replyTarget ? { ...(request.replyTarget.messageId ? { reply_to_message_id: request.replyTarget.messageId } : {}), reply_to_content: request.replyTarget.content, reply_to_sender: request.replyTarget.sender } : {}) });
      // The durable sender always supplies operation IDs. Legacy /compact and SDK
      // sends remain valid API variants but cannot establish a durable acceptance.
      if (!("found" in result)) throw new ClientApiError("发送响应缺少操作回执", "invalid_response");
      requireSessionKey(result.session.key, roleId);
      if (result.operation_id !== operationId || result.turn_id !== turnId) throw new ClientApiError("发送响应与操作标识不一致", "invalid_response");
      return receipt(result);
    },
    async operation(operation) {
      const result = await options.request("chat.operation", { role_id: operation.roleId, operation_id: operation.operationId });
      if (result.operation_id !== operation.operationId) throw new ClientApiError("查询响应与操作标识不一致", "invalid_response");
      if (result.found) requireSessionKey(result.session.key, operation.roleId);
      return receipt(result);
    },
    async cancel(roleId, turnId) {
      const payload = await options.request("chat.cancel", { role_id: roleId, turn_id: turnId });
      requireSessionKey(payload.session_key, roleId);
      if (payload.status === "mismatch") throw new ClientApiError(payload.message || "回合已改变，请刷新会话", "turn_mismatch");
      return { found: true, status: payload.status, turnId: payload.turn_id, message: payload.message_payload ?? null, summary: payload.session ?? undefined };
    },
  };
}
