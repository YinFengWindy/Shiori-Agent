import type { ClientMedia } from "../platform/ClientHost";
/** A public envelope has no desktop/plugin control methods. */
export type PublicEvent = {
    type: string;
    method: string;
    payload: Record<string, unknown>;
    epoch?: string;
    watermark?: number;
};
/** A failed transport may have accepted a write; callers must query its stable operation ID. */
export class ConnectionError extends Error {
    constructor(message: string, readonly uncertain = false) { super(message); }
}
/** Owns one authenticated same-origin socket; reconnecting never replays pending requests. */
export class WebConnection {
    private socket: WebSocket | null = null;
    private pending = new Map<string, {
        resolve: (value: Record<string, unknown>) => void;
        reject: (error: Error) => void;
        timer: ReturnType<typeof setTimeout>;
    }>();
    private listeners = new Set<(event: PublicEvent) => void>();
    private generation = 0;
    constructor(private onClose: () => void) { }
    subscribe(listener: (event: PublicEvent) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
    async connect() {
        this.close();
        const generation = this.generation;
        const socket = new WebSocket(new URL("/api/ws", location.href).href.replace(/^http/, "ws"));
        this.socket = socket;
        await new Promise<void>((resolve, reject) => { socket.onopen = () => resolve(); socket.onerror = () => reject(new ConnectionError("连接失败")); socket.onclose = () => reject(new ConnectionError("连接已关闭")); });
        if (generation !== this.generation) {
            socket.close();
            throw new ConnectionError("连接已替换");
        }
        socket.onmessage = event => {
            if (generation !== this.generation)
                return;
            let message: PublicEvent & {
                id?: string;
                error?: {
                    message: string;
                };
            };
            try {
                message = JSON.parse(String(event.data));
            }
            catch {
                socket.close();
                return;
            }
            if (message.type === "event") {
                for (const listener of this.listeners)
                    listener(message);
                return;
            }
            const pending = message.id ? this.pending.get(message.id) : undefined;
            if (!pending)
                return;
            this.pending.delete(message.id!);
            clearTimeout(pending.timer);
            if (message.error)
                pending.reject(new ConnectionError(message.error.message));
            else
                pending.resolve(message.payload);
        };
        socket.onclose = () => { if (generation !== this.generation)
            return; this.rejectPending(); this.onClose(); };
    }
    request(method: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
        if (this.socket?.readyState !== WebSocket.OPEN)
            return Promise.reject(new ConnectionError("连接未就绪"));
        const id = crypto.randomUUID();
        return new Promise((resolve, reject) => { const timer = setTimeout(() => { this.pending.delete(id); reject(new ConnectionError("请求结果尚未确认", true)); }, 30000); this.pending.set(id, { resolve, reject, timer }); this.socket!.send(JSON.stringify({ id, method, payload })); });
    }
    private rejectPending() { for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new ConnectionError("连接中断，结果尚未确认", true));
    } this.pending.clear(); }
    close() { this.generation++; this.socket?.close(); this.socket = null; this.rejectPending(); }
}
/** Fetch only same-origin authenticated business endpoints. */
export async function publicJson(path: string, options?: RequestInit): Promise<Record<string, unknown>> {
    const response = await fetch(path, { ...options, credentials: "same-origin", cache: "no-store" });
    if (!response.ok)
        throw new ConnectionError(response.status === 401 ? "设备未配对或授权已撤销" : response.status === 502 || response.status === 503 ? "电脑后端暂时不可达" : "请求失败（" + response.status + "）");
    return response.json();
}
/** Uploads selected images sequentially; no chat is sent until all uploads succeed. */
export async function uploadImages(roleId: string, files: File[], media: Map<string, ClientMedia>): Promise<string[]> {
    if (files.length > 8)
        throw new Error("每次最多选择 8 张图片");
    const ids: string[] = [];
    try {
        for (const file of files) {
            if (!file.type.startsWith("image/") || file.size > 16 * 1024 * 1024)
                throw new Error("请选择不超过 16 MB 的图片");
            const result = await publicJson("/api/uploads?role_id=" + encodeURIComponent(roleId) + "&name=" + encodeURIComponent(file.name), { method: "POST", headers: { "Content-Type": file.type }, body: file });
            if (typeof result.upload_id !== "string" || !result.media || typeof result.media !== "object")
                throw new Error("上传响应无效");
            const item = result.media as ClientMedia;
            media.set(result.upload_id, item);
            media.set(item.url, item);
            ids.push(result.upload_id);
        }
        return ids;
    }
    catch (error) {
        await Promise.allSettled(ids.map(id => fetch("/api/uploads/" + encodeURIComponent(id), { method: "DELETE", credentials: "same-origin" })));
        throw error;
    }
}
