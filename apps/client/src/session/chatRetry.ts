import type { SessionPayload } from "@yinfengwindy/shiori-sdk";
import type { ClientRequest } from "../api/clientApi";
import { isUncertainClientError } from "../api/clientApi";
import { findChatRetryTarget } from "../chat/chatFailedTurn";
import { getChatMessageReactKey } from "../chat/chatMessageIdentity";
import type { createChatSession } from "./createChatSession";

/** Retry one persisted user row, never synthesize a second user send. */
export function createChatRetry(options: {
  request: ClientRequest;
  owner: ReturnType<typeof createChatSession<SessionPayload>>;
  read(roleId: string): SessionPayload | null;
  updateSession(roleId: string, update: (current: SessionPayload | null) => SessionPayload | null): void;
  report(message: string, roleId: string, failure?: unknown): void;
  generation(): number;
}) {
  return async (roleId: string, errorKey: string): Promise<boolean> => {
    const session = options.read(roleId);
    if (!session || options.owner.active(roleId)) return false;
    const target = findChatRetryTarget(session.messages, errorKey);
    if (!target) return false;
    const generation = options.generation();
    const row = session.messages.find((message, index) => getChatMessageReactKey(message, index) === errorKey);
    const turnId = crypto.randomUUID();
    options.owner.beginTurn(roleId, turnId);
    options.updateSession(roleId, current => current && { ...current,
      messages: current.messages.filter((message, index) => getChatMessageReactKey(message, index) !== errorKey) });
    try {
      await options.request("chat.retry", { role_id: roleId, turn_id: turnId, user_message_id: target.userMessageId });
      return generation === options.generation();
    } catch (error) {
      if (generation !== options.generation() || !options.owner.isCurrent(roleId, turnId)) return false;
      // A lost acknowledgement can conceal an active retry. Refresh task ownership;
      // retry is never replayed automatically and the original user row is retained.
      if (isUncertainClientError(error)) {
        await options.owner.sync(roleId);
        if (generation !== options.generation()) return false;
        options.report("重试结果尚未确认，请核对会话后再操作", roleId, error);
      } else {
        options.owner.complete(roleId, turnId);
        if (row) options.updateSession(roleId, current => current && { ...current, messages: [...current.messages, row] });
        options.report(error instanceof Error ? error.message : String(error), roleId, error);
        // Admission can race a newer persisted reply. Reconcile the failure
        // against the authoritative timeline instead of leaving it retryable.
        await options.owner.sync(roleId);
      }
      return false;
    }
  };
}
