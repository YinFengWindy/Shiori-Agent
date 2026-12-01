import type { ChatSession, ChatSendRequest } from "../shared/types";
import { buildOptimisticUserChatMessage } from "../chat/chatComposerState";
import { mergeSessionMessage } from "../app/sessionMessagePagination";
import { finalizeChatCancellation } from "../chat/chatStreamingState";
import type { ChatState, ChatTransport, OperationReceipt, PendingOperation } from "./types";
import type { OperationJournal } from "./operationJournal";
import { getChatDraftSubmissionId } from "../chat/chatDraftStore";

/** One sender/canceller for both hosts, with durable IDs and no automatic replay. */
export function createChatOperations<S extends ChatSession>(transport: ChatTransport<S>, state: ChatState<S>, journal: OperationJournal) {
  const active = new Map<string, { turnId: string; cancelling: boolean }>();
  const inFlight = new Set<string>();
  let lifetime = 0;
  function turn(roleId: string, value: { turnId: string; cancelling: boolean } | null) {
    if (value) active.set(roleId, value); else active.delete(roleId);
    state.turn(roleId, value);
  }
  function belongsTo(receipt: OperationReceipt, operation: PendingOperation) {
    return receipt.turnId === operation.turnId && (!receipt.message
      || receipt.message.metadata?.client_message_id === operation.messageId);
  }
  function accept(scope: string, operation: PendingOperation, receipt: OperationReceipt) {
    journal.remove(scope, operation.operationId);
    state.accepted?.(operation);
    const session = state.read(operation.roleId);
    if (session) state.write(operation.roleId, { ...session, messages: receipt.message
      ? mergeSessionMessage(session.messages, receipt.message)
      : session.messages.filter(message => message.metadata?.client_message_id !== operation.messageId) });
    if (["completed", "failed", "cancelled", "interrupted"].includes(receipt.status)
      && active.get(operation.roleId)?.turnId === operation.turnId) turn(operation.roleId, null);
    if (receipt.status === "interrupted") state.report("消息已接纳，但回复已中断；不会自动重新执行工具");
  }
  async function reconcile(roleId: string): Promise<void> {
    const life = lifetime, scope = await transport.scope();
    for (const operation of journal.list(scope).filter(item => item.roleId === roleId)) {
      if (inFlight.has(operation.operationId)) continue;
      const receipt = await transport.operation(operation);
      if (life !== lifetime) return;
      if (!receipt.found) {
        state.report("这条消息尚未确认接纳；再次发送相同内容会使用原请求核对");
        continue;
      }
      if (!belongsTo(receipt, operation)) {
        state.report("未确认消息与服务端回执不一致，已停止恢复这条消息");
        continue;
      }
      accept(scope, operation, receipt);
    }
  }
  async function send(roleId: string, request: ChatSendRequest): Promise<boolean> {
    const session = state.read(roleId);
    if (!session || (!request.content.trim() && !request.attachments.length)) return false;
    const life = lifetime;
    const draftSubmissionId = getChatDraftSubmissionId(request);
    let operation: PendingOperation | undefined, scope = "";
    try {
      const identity = transport.scope();
      scope = typeof identity === "string" ? identity : await identity;
      if (life !== lifetime) return false;
      const pending = journal.list(scope).find(item => item.roleId === roleId && !inFlight.has(item.operationId));
      if (pending && JSON.stringify(pending.request) !== JSON.stringify(request)) {
        state.report("当前角色仍有未确认消息，请重新连接核对后再发送");
        return false;
      }
      operation = pending ?? { roleId, request, operationId: crypto.randomUUID(), turnId: crypto.randomUUID(), messageId: crypto.randomUUID() };
      if (draftSubmissionId) operation = { ...operation, draftSubmissionId };
      if (inFlight.has(operation.operationId)) return false;
      journal.put(scope, operation); // Storage failure stops before any network write.
      inFlight.add(operation.operationId);
      const optimistic = buildOptimisticUserChatMessage(request.content, request.attachments, request.replyTarget, operation.messageId);
      const current = state.read(roleId);
      if (current) state.write(roleId, { ...current, messages: mergeSessionMessage(current.messages, optimistic) });
      turn(roleId, { turnId: operation.turnId, cancelling: false });
      const receipt = await transport.send(operation);
      if (life !== lifetime) return true;
      journal.remove(scope, operation.operationId);
      state.accepted?.(operation);
      const latest = state.read(roleId);
      const currentTurn = active.get(roleId)?.turnId;
      if (currentTurn && currentTurn !== operation.turnId && receipt.message?.metadata?.client_message_id !== operation.messageId) return true;
      if (latest) state.write(roleId, { ...latest, messages: receipt.message
        ? mergeSessionMessage(latest.messages, receipt.message)
        : latest.messages.filter(message => message.metadata?.client_message_id !== operation!.messageId),
        ...(currentTurn === operation.turnId ? receipt.summary : {}) });
      if (["completed", "failed", "cancelled", "interrupted"].includes(receipt.status)
        && active.get(roleId)?.turnId === operation.turnId) turn(roleId, null);
      return true;
    } catch (error) {
      if (life !== lifetime) return true;
      let failure = error;
      if (operation) {
        // Even an error response may follow the durable user-message commit.
        // Query before rollback; never turn a lost acknowledgement into a new ID.
        let receipt: OperationReceipt | undefined;
        try { receipt = await transport.operation(operation); } catch { /* Retain the journal when verification is unavailable. */ }
        if (life !== lifetime) return false;
        if (receipt?.found && belongsTo(receipt, operation)) {
          accept(scope, operation, receipt);
          return true;
        }
        if (receipt?.found) failure = new Error("发送请求与既有回执冲突，消息未发送");
        else if (!receipt || transport.uncertain(error)) {
          // Retain every unconfirmed operation, but a late failure cannot interrupt a newer turn.
          if (active.get(roleId)?.turnId === operation.turnId) {
            state.report("发送结果尚未确认，已保留消息；重新连接后核对，不会自动重发");
          }
          return false;
        }
      }
      if (operation) {
        journal.remove(scope, operation.operationId);
        if (active.get(roleId)?.turnId !== operation.turnId) return false;
        const current = state.read(roleId);
        if (current) {
          const messages = current.messages.filter(message => message.metadata?.client_message_id !== operation!.messageId);
          state.write(roleId, messages.length === session.messages.length && messages.every((message, index) => message === session.messages[index]) ? session : { ...current, messages });
        }
        if (active.get(roleId)?.turnId === operation.turnId) turn(roleId, null);
      }
      state.report(failure instanceof Error ? failure.message : String(failure));
      return false;
    } finally { if (operation) inFlight.delete(operation.operationId); }
  }
  async function cancel(roleId: string): Promise<boolean> {
    const current = active.get(roleId);
    if (!current || current.cancelling) return false;
    const life = lifetime;
    turn(roleId, { ...current, cancelling: true });
    try {
      const receipt = await transport.cancel(roleId, current.turnId);
      if (life === lifetime && active.get(roleId)?.turnId === current.turnId) {
        const session = state.read(roleId);
        if (session) {
          const messages = receipt.message ? mergeSessionMessage(session.messages, receipt.message) : session.messages;
          const ended = finalizeChatCancellation({ ...session, messages }, receipt.status === "idle" ? "idle" : "interrupted", current.turnId);
          state.write(roleId, { ...session, ...receipt.summary, messages: ended.messages });
        }
        turn(roleId, null);
      }
      return true;
    } catch (error) {
      if (life === lifetime && active.get(roleId)?.turnId === current.turnId) turn(roleId, { ...current, cancelling: false });
      if (life === lifetime && active.get(roleId)?.turnId === current.turnId) state.report(error instanceof Error ? error.message : String(error)); return false;
    }
  }
  return { send, cancel, reconcile, turn,
    complete: (roleId: string, turnId: string) => { if (active.get(roleId)?.turnId === turnId) turn(roleId, null); },
    active: (roleId: string) => active.get(roleId), reset: () => { lifetime++; active.clear(); inFlight.clear(); } };
}
