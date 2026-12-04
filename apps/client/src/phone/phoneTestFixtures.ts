import type { ClientPhoneConversation, ClientPhoneMember, ClientPhoneMessage } from "../api/responses.generated";

/** Generated public DTO fixtures shared by the phone's isolation regressions. */
export function conversation(threadId = "network:qq:group:1"): ClientPhoneConversation {
  return { thread_id: threadId, account_id: "account", channel: "qq", chat_type: "group", display_name: "Group", avatar_abs: null,
    avatar_resource: null, is_user_chat: false, listening_supported: true,
    last_message: { role: "user", content: "last", timestamp: "2026-12-04T12:00:00Z", has_media: false, sender_name: "A" } };
}

/** An observed member, never a synthetic main-chat identity. */
export function member(senderId: string): ClientPhoneMember {
  return { channel: "qq", sender_id: senderId, call_name: senderId, nicknames: [], brief: "old brief", profile: "old profile" };
}

/** Equal IDs across these two stores remain distinct visible rows. */
export function message(id: string, listened = false, minute = 10): ClientPhoneMessage {
  return { id, seq: minute, sender: "other", sender_id: "A", sender_name: "A", sender_is_user: false,
    sender_avatar_abs: null, sender_avatar_resource: null, mentions: [], quote: null,
    content: `${listened ? "heard" : "said"}:${id}`, media: [], media_items: [], timestamp: `2026-12-04T12:${minute}:00Z`, listened };
}
