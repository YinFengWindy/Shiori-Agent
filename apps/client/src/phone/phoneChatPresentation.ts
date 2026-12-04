import { chatListDayLabel } from "../roles/roleChatPreview";
import { formatHourMinute, parseTimestamp } from "../shared/format";
import type { ClientPhoneConversation, ClientPhoneMessage } from "../api/responses.generated";
import { extractChatPreviewText } from "../../../desktop/src/shared/chatPreviewText";

/** Preserve the original plain preview and group-only sender prefix. */
export function phoneConversationPreview(conversation: ClientPhoneConversation) {
  const { last_message: last } = conversation;
  const content = extractChatPreviewText(last.content) || (last.has_media ? "[图片]" : "");
  return conversation.chat_type === "group" && last.role === "user" && last.sender_name
    ? `${last.sender_name}：${content}` : content;
}

/** Preserve the original phone conversation pause separators. */
export function phoneSeparatorTime(timestamp: string, now: Date) {
  const date = parseTimestamp(timestamp);
  if (!date) return "";
  const day = chatListDayLabel(date, now);
  return day ? `${day} ${formatHourMinute(date)}` : formatHourMinute(date);
}

/** The two stores may use the same row ID; source is always part of presentation identity. */
export function phoneMessageKey(message: ClientPhoneMessage) {
  return `${message.listened ? "listening" : "conversation"}:${message.id}`;
}

/** A pause over five minutes inserts the same centered timestamp as the original phone view. */
export function phoneChatItems(messages: readonly ClientPhoneMessage[], now: Date) {
  const items: Array<{ kind: "time"; key: string; label: string } | { kind: "message"; key: string; message: ClientPhoneMessage }> = [];
  let previousTime: number | null = null;
  for (const message of messages) {
    const time = parseTimestamp(message.timestamp)?.getTime() ?? null;
    const key = phoneMessageKey(message);
    if (time !== null && (previousTime === null || time - previousTime > 5 * 60_000)) {
      items.push({ kind: "time", key: `time:${key}`, label: phoneSeparatorTime(message.timestamp, now) });
    }
    if (time !== null) previousTime = time;
    items.push({ kind: "message", key, message });
  }
  return items;
}
