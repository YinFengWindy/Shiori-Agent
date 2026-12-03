import type { ClientRole } from "../api/responses.generated";
import type { RoleRecord, SessionPayload } from "@yinfengwindy/shiori-sdk";
/** Fields the shared chat reads; host management fields stay outside this contract. */
export type ChatRole = Pick<RoleRecord, "id" | "name" | "description" | "avatar_abs"> & Pick<Partial<ClientRole>, "avatar_resource">;
/** Shared conversation projection, independent of private session metadata. */
export type ChatSession = Pick<SessionPayload, "key" | "created_at" | "updated_at" | "messages" | "pagination">;
/** Referenced message shown above the composer. */
export type ChatReplyTarget = { messageId: string; messageKey?: string; content: string; sender: string; preview: string };
/** Explicit navigation provenance; local DOM identities never become wire message IDs. */
export type ChatMessageReference = { messageId: string; messageKey?: never } | { messageKey: string; messageId?: never };
/** Prepared attachment identifiers are opaque to the composer. */
export type ChatSendRequest = {content:string; attachments:string[]; replyTarget:ChatReplyTarget|null};
export type ChatTurnMetrics = { total_tokens?:number; thinking_duration_ms?:number };
