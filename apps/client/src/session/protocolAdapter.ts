import type { SessionMessage } from "@yinfengwindy/shiori-sdk";
import type { ChatSession } from "../shared/types";
import { isRecord } from "../shared/isRecord";
import { parseSessionMessagePage } from "../app/sessionMessagePagination";
import type { ChatTransport, OperationReceipt, PendingOperation, SessionSnapshot } from "./types";

function message(value: unknown): value is SessionMessage {
  return isRecord(value) && typeof value.role === "string" && typeof value.content === "string";
}
/** Parse host-independent receipt fields; each transport resolves its media representation. */
export function parseOperationReceipt(payload: Record<string, unknown>, project: (message: SessionMessage) => SessionMessage): OperationReceipt {
  return { found: payload.found !== false, status: String(payload.status ?? "accepted"),
    turnId: String(payload.turn_id ?? ""), message: message(payload.message) ? project(payload.message) : null };
}
/** Translate the shared chat protocol while preserving each host's real session type. */
export function createChatTransport<S extends ChatSession>(options: {
  request(method: string, payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  scope(): string | Promise<string>;
  session(payload: Record<string, unknown>): S;
  message(message: SessionMessage): SessionMessage;
  uncertain(error: unknown): boolean;
  summary?(payload: Record<string, unknown>): OperationReceipt["summary"];
}): ChatTransport<S> {
  function receipt(payload: Record<string, unknown>) { return { ...parseOperationReceipt(payload, options.message), summary: options.summary?.(payload) }; }
  return {
    scope: options.scope, uncertain: options.uncertain,
    async sync(roleId) {
      const payload = await options.request("session.sync", { role_id: roleId });
      if (typeof payload.revision !== "number" || typeof payload.epoch !== "string") throw new Error("同步响应缺少修订信息");
      const turn = payload.active_turn;
      const result: SessionSnapshot<S> = { session: options.session(payload), revision: payload.revision, epoch: payload.epoch,
        activeTurn: isRecord(turn) && typeof turn.turn_id === "string" ? { turnId: turn.turn_id, cancelling: turn.status === "cancelling" } : null,
        watermark: typeof payload.watermark === "number" ? payload.watermark : undefined,
        observedWatermark: typeof payload.observed_watermark === "number" ? payload.observed_watermark : undefined,
        connectionId: typeof payload.connection_id === "string" ? payload.connection_id : undefined };
      return result;
    },
    async page(roleId, before, limit) {
      const payload = await options.request("session.messagesPage", { role_id: roleId, before_seq: before, limit });
      const page = parseSessionMessagePage(payload.page);
      if (!page || !isRecord(payload.page) || typeof payload.page.revision !== "number") throw new Error("分页响应无效");
      return { page: { ...page, messages: page.messages.map(options.message) }, revision: payload.page.revision };
    },
    async send(operation: PendingOperation) {
      const { request, roleId, operationId, turnId, messageId } = operation;
      return receipt(await options.request("chat.send", { role_id: roleId, content: request.content, media: request.attachments,
        operation_id: operationId, turn_id: turnId, client_message_id: messageId,
        ...(request.replyTarget ? { reply_to_message_id: request.replyTarget.messageId, reply_to_content: request.replyTarget.content, reply_to_sender: request.replyTarget.sender } : {}) }));
    },
    async operation(operation) { return receipt(await options.request("chat.operation", { role_id: operation.roleId, operation_id: operation.operationId })); },
    async cancel(roleId, turnId) {
      const payload = await options.request("chat.cancel", { role_id: roleId, session_key: `role:${roleId}`, turn_id: turnId });
      if (payload.status !== "interrupted" && payload.status !== "idle") throw new Error("中止回复失败");
      return receipt({ ...payload, message: payload.message_payload });
    },
  };
}
