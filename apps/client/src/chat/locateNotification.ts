import type { ClientRequest } from "../api/clientApi";
import type { MessageNavigator } from "./messageNavigator";

/** No path or URL from the OS is a navigation authority. Resolve the exact saved conversation again. */
export type NotificationLocation = {
  instanceId: string; roleId: string; sessionKey: string; generation: string; messageId: string;
};

/** Acknowledge only a located message or an explicitly declined click. Neither marks a message read. */
export async function locateNotification(
  target: NotificationLocation, request: ClientRequest, navigator: MessageNavigator, current: () => boolean,
  acknowledge: () => Promise<unknown>,
) {
  if (!current()) return;
  const snapshot = await request("notifications.sync", {});
  if (!current()) return;
  const head = snapshot.sessions.find(row => row.role_id === target.roleId && row.session_key === target.sessionKey
    && row.generation === target.generation);
  if (snapshot.instance_id !== target.instanceId || !head || !target.messageId) {
    throw new Error("原通知对应的实例或会话已不可用");
  }
  const page = await request("notifications.page", {
    role_id: head.role_id, session_key: head.session_key, generation: head.generation,
    after_seq: head.head_seq, through_seq: head.head_seq, active_ids: [target.messageId],
  });
  if (!current()) return;
  if (!page.active.some(row => row.message_id === target.messageId)) throw new Error("原消息已读或已撤回");
  let declined = false;
  const located = await navigator.locate({ roleId: target.roleId, messageId: target.messageId }, current, () => { declined = true; });
  // Losing the socket retires navigation, not a user's decision on an already open prompt.
  // Both local mailboxes compare the exact token; teardown and invalidation never decline.
  if (declined || (located && current())) await acknowledge();
}
