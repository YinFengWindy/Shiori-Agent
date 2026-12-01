import type { SessionMessage, RoleRecord } from "@yinfengwindy/shiori-sdk";
import type { ChatRole, ChatSession } from "../shared/types";
import type { ClientMedia } from "../platform/ClientHost";
import { parseSessionMessagePage, getSessionPaginationState } from "../app/sessionMessagePagination";
import { isRecord } from "../shared/isRecord";
export type WebRole = ChatRole & Pick<RoleRecord, "last_message"> & {
    background: string;
};
/** Parse the deliberately small public role projection. */
export function parseRoles(value: unknown): WebRole[] { if (!Array.isArray(value))
    throw new Error("角色列表无效"); return value.map(item => { if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string")
    throw new Error("角色信息无效"); return { id: item.id, name: item.name, description: typeof item.description === "string" ? item.description : "", avatar_abs: typeof item.avatar === "string" ? item.avatar : "", background: typeof item.background === "string" ? item.background : "", last_message: isRecord(item.last_message) && typeof item.last_message.role === "string" && typeof item.last_message.content === "string" && typeof item.last_message.timestamp === "string" ? { role: item.last_message.role, content: item.last_message.content, timestamp: item.last_message.timestamp, has_media: item.last_message.has_media === true } : null }; }); }
/** Retain original media positions while registering display descriptors. */
export function registerMessageMedia(message: SessionMessage, media: Map<string, ClientMedia>): SessionMessage {
    const record: unknown = message;
    const descriptors = isRecord(record) && Array.isArray(record.media_items) ? record.media_items : [];
    if (!descriptors.length)
        return message;
    const paths: string[] = [];
    for (const item of descriptors) {
        if (!isRecord(item) || typeof item.index !== "number" || typeof item.url !== "string" || typeof item.mime_type !== "string" || typeof item.name !== "string" || typeof item.kind !== "string")
            continue;
        media.set(item.url, { url: item.url, mime_type: item.mime_type, name: item.name, kind: item.kind });
        paths[item.index] = item.url;
    }
    return { ...message, media: paths };
}
/** A public session does not pretend to contain private metadata or consolidation fields. */
export function parseSession(payload: Record<string, unknown>, media: Map<string, ClientMedia>): ChatSession {
    const summary = payload.session, page = parseSessionMessagePage(payload.page);
    if (!isRecord(summary) || typeof summary.key !== "string" || typeof summary.created_at !== "string" || typeof summary.updated_at !== "string" || !page)
        throw new Error("会话响应无效");
    return { key: summary.key, created_at: summary.created_at, updated_at: summary.updated_at, messages: page.messages.map(message => registerMessageMedia(message, media)), pagination: getSessionPaginationState(page) };
}
