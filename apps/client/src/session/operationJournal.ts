import type { PendingOperation } from "./types";
import { isRecord } from "../shared/isRecord";

function parse(value: unknown): PendingOperation {
  if (!isRecord(value) || typeof value.roleId !== "string" || typeof value.operationId !== "string"
    || typeof value.turnId !== "string" || typeof value.messageId !== "string" || !isRecord(value.request)) {
    throw new Error("未确认消息记录已损坏，请保留数据后重试");
  }
  const request = value.request;
  if (typeof request.content !== "string" || !Array.isArray(request.attachments)
    || !request.attachments.every((item): item is string => typeof item === "string")) throw new Error("未确认附件记录无效");
  const reply = request.replyTarget;
  if (reply !== null && (!isRecord(reply) || typeof reply.messageId !== "string"
    || typeof reply.content !== "string" || typeof reply.sender !== "string" || typeof reply.preview !== "string")) throw new Error("未确认引用记录无效");
  return { roleId: value.roleId, operationId: value.operationId, turnId: value.turnId, messageId: value.messageId,
    ...(typeof value.draftSubmissionId === "string" ? { draftSubmissionId: value.draftSubmissionId } : {}),
    request: { content: request.content, attachments: request.attachments,
      replyTarget: reply === null ? null : { messageId: String(reply.messageId), ...(typeof reply.messageKey === "string" ? { messageKey: reply.messageKey } : {}), content: String(reply.content), sender: String(reply.sender), preview: String(reply.preview) } } };
}

/** Durable receipts are not an offline queue: only an explicit send writes a record. */
export class OperationJournal {
  constructor(private readonly storage: Storage) {}
  private key(scope: string) { return `shiori.pending-operations:${encodeURIComponent(scope)}`; }
  list(scope: string): PendingOperation[] {
    const raw = this.storage.getItem(this.key(scope));
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) throw new Error("未确认消息记录无效");
    return value.map(parse);
  }
  put(scope: string, operation: PendingOperation): void {
    const records = this.list(scope).filter(item => item.operationId !== operation.operationId);
    if (records.length >= 64) throw new Error("未确认消息过多，请先重新连接核对");
    this.storage.setItem(this.key(scope), JSON.stringify([...records, operation]));
  }
  remove(scope: string, id: string): void {
    const next = this.list(scope).filter(item => item.operationId !== id);
    if (next.length) this.storage.setItem(this.key(scope), JSON.stringify(next));
    else this.storage.removeItem(this.key(scope));
  }
  clear(scope: string): void { this.storage.removeItem(this.key(scope)); }
}
