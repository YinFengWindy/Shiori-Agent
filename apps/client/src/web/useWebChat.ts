import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { useLatestRef, type SessionMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientMedia } from "../platform/ClientHost";
import type { ChatSendRequest, ChatSession } from "../shared/types";
import { applyChatStreamDelta, applyChatToolStarted, applyChatToolCompleted, finishChatStream, failChatStream } from "../chat/chatStreamingState";
import { mergeSessionMessage, parseSessionMessagePage, getSessionPaginationState } from "../app/sessionMessagePagination";
import { buildOptimisticUserChatMessage } from "../chat/chatComposerState";
import { isRecord } from "../shared/isRecord";
import { WebConnection, publicJson, type PublicEvent, ConnectionError } from "./connection";
import { parseRoles, parseSession, registerMessageMedia, type WebRole } from "./projection";
/** Browser transport composition; chat reducers/drafts/rendering are shared with Windows. */
export function useWebChat() {
    const [status, setStatus] = useState<"connecting" | "pairing" | "ready" | "offline">("connecting");
    const [error, setError] = useState("");
    const [roles, setRoles] = useState<WebRole[]>([]);
    const [roleId, setRoleId] = useState("");
    const [session, setSession] = useState<ChatSession | null>(null);
    const [turns, setTurns] = useState<Record<string, string>>({});
    const [instanceId, setInstanceId] = useState("");
    const media = useMemo(() => new Map<string, ClientMedia>(), []);
    const [pairToken] = useState(() => { const token = new URLSearchParams(location.hash.slice(1)).get("ticket") ?? location.hash.slice(1); if (location.hash)
        history.replaceState(null, "", location.pathname); return token; });
    const latest = useLatestRef({ roleId, session, status });
    const connection = useMemo(() => new WebConnection(() => setStatus("offline")), []);
    const generation = useMemo(() => ({ value: 0 }), []);
    const receive = (event: PublicEvent) => {
        const p = event.payload;
        if (event.method === "roles.updated") {
            void refreshRoles().catch(reportError);
            return;
        }
        const key = typeof p.session_key === "string" ? p.session_key : isRecord(p.session) && typeof p.session.key === "string" ? p.session.key : "";
        const turn = typeof p.turn_id === "string" ? p.turn_id : "";
        if (event.method === "chat.delta" || event.method === "chat.tool.started")
            setTurns(t => ({ ...t, [key]: turn }));
        if (["chat.done", "chat.error", "chat.cancelled"].includes(event.method))
            setTurns(t => { if (t[key] !== turn)
                return t; const n = { ...t }; delete n[key]; return n; });
        setSession(current => {
            if (!current || current.key !== key)
                return current;
            if (event.method === "chat.delta")
                return applyChatStreamDelta(current, String(p.content_delta ?? ""), String(p.thinking_delta ?? ""), turn);
            if (event.method === "chat.tool.started")
                return applyChatToolStarted(current, { turnId: turn, iteration: Number(p.iteration ?? 1), callId: String(p.call_id ?? ""), toolName: String(p.tool_name ?? ""), arguments: {} });
            if (event.method === "chat.tool.completed")
                return applyChatToolCompleted(current, { turnId: turn, iteration: Number(p.iteration ?? 1), callId: String(p.call_id ?? ""), toolName: String(p.tool_name ?? ""), arguments: {}, finalArguments: {}, status: String(p.status ?? ""), resultPreview: String(p.result_preview ?? "") });
            if (event.method === "chat.done")
                return finishChatStream(current, {}, turn);
            if (event.method === "chat.error" || event.method === "chat.cancelled")
                return failChatStream(current, turn);
            const incoming = Array.isArray(p.messages) ? p.messages : isRecord(p.message) ? [p.message] : [];
            let messages = current.messages;
            for (const m of incoming) {
                if (isRecord(m) && typeof m.role === "string" && typeof m.content === "string")
                    messages = mergeSessionMessage(messages, registerMessageMedia(m as SessionMessage, media));
            }
            return messages === current.messages ? current : { ...current, messages };
        });
    };
    const receiver = useLatestRef(receive);
    useEffect(() => { const off = connection.subscribe(e => receiver.current(e)); return () => { off(); connection.close(); }; }, [connection, receiver]);
    function reportError(e: unknown) { setError(e instanceof Error ? e.message : String(e)); }
    async function refreshRoles() { const result = await connection.request("roles.list", {}); setRoles(parseRoles(result.roles)); }
    async function connect() { const g = ++generation.value; setStatus("connecting"); setError(""); try {
        const auth = await publicJson("/api/session");
        if (g !== generation.value)
            return;
        setInstanceId(String(auth.instance_id ?? ""));
        await connection.connect();
        await refreshRoles();
        if (g !== generation.value)
            return;
        setStatus("ready");
        if (latest.current.roleId)
            await openRole(latest.current.roleId);
    }
    catch (e) {
        if (g !== generation.value)
            return;
        reportError(e);
        setStatus(String(e).includes("配对") ? "pairing" : "offline");
    } }
    const initialConnect = useEffectEvent(connect);
    useEffect(() => { void initialConnect(); return () => { generation.value++; }; }, [generation]);
    async function pair(name: string) { setError(""); try {
        await publicJson("/api/pair", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket: pairToken, name }) });
        await connect();
    }
    catch (e) {
        reportError(e);
    } }
    async function openRole(id: string) { setRoleId(id); setSession(null); const g = ++generation.value; try {
        const result = await connection.request("session.openByRole", { role_id: id });
        if (g !== generation.value)
            return;
        setSession(parseSession(result, media));
    }
    catch (e) {
        if (g === generation.value)
            reportError(e);
    } }
    async function loadOlder() { const current = latest.current.session; const id = latest.current.roleId; if (!current?.pagination?.has_more || current.pagination.next_before_seq == null)
        return false; try {
        const result = await connection.request("session.messagesPage", { role_id: id, before_seq: current.pagination.next_before_seq, limit: current.pagination.limit });
        const page = parseSessionMessagePage(result.page);
        if (!page)
            throw new Error("历史分页无效");
        setSession(s => s?.key === current.key ? { ...s, messages: page.messages.map(m => registerMessageMedia(m, media)).reduce((rows, m) => mergeSessionMessage(rows, m), s.messages), pagination: getSessionPaginationState(page) } : s);
        return true;
    }
    catch (e) {
        reportError(e);
        return false;
    } }
    async function send(request: ChatSendRequest) {
        const current = latest.current.session, id = latest.current.roleId;
        if (!current || latest.current.status !== "ready")
            return false;
        const operationId = crypto.randomUUID(), turnId = crypto.randomUUID(), messageId = crypto.randomUUID();
        const payload = { role_id: id, content: request.content, media: request.attachments, operation_id: operationId, turn_id: turnId, client_message_id: messageId, ...(request.replyTarget ? { reply_to_message_id: request.replyTarget.messageId, reply_to_content: request.replyTarget.content, reply_to_sender: request.replyTarget.sender } : {}) };
        const pending = buildOptimisticUserChatMessage(request.content, request.attachments, request.replyTarget, messageId);
        setSession(s => s?.key === current.key ? { ...s, messages: [...s.messages, pending] } : s);
        setTurns(t => ({ ...t, [current.key]: turnId }));
        try {
            const result = await connection.request("chat.send", payload);
            if (isRecord(result.message) && typeof result.message.role === "string" && typeof result.message.content === "string")
                setSession(s => s?.key === current.key ? { ...s, messages: mergeSessionMessage(s.messages, registerMessageMedia(result.message as SessionMessage, media)) } : s);
            return true;
        }
        catch (e) {
            reportError(e);
            if (e instanceof ConnectionError && e.uncertain) {
                setError("发送结果尚未确认，请重新连接后核对历史");
                return true;
            }
            setSession(s => s?.key === current.key ? { ...s, messages: s.messages.filter(m => m.metadata?.client_message_id !== messageId) } : s);
            setTurns(t => { const n = { ...t }; delete n[current.key]; return n; });
            return false;
        }
    }
    async function cancel() { const current = latest.current.session; if (!current)
        return; try {
        await connection.request("chat.cancel", { role_id: latest.current.roleId, turn_id: turns[current.key] });
    }
    catch (e) {
        reportError(e);
    } }
    return { status, error, setError, roles, roleId, session, instanceId, media, pairToken, pair, connect, openRole, back: () => setRoleId(""), send, cancel, loadOlder, sending: Boolean(session && turns[session.key]) };
}
