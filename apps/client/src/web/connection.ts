import type { ClientMedia } from "../platform/ClientHost";
import type { ChatEvent } from "../session/types";
import { isRecord } from "../shared/isRecord";

export type PublicEvent = ChatEvent & { type: string };
/** A transport failure after submission may conceal a successfully accepted write. */
export class ConnectionError extends Error {
  constructor(message: string, readonly uncertain = false, readonly code = "connection") { super(message); }
}
/** Own one authenticated socket. A new connection never replays pending commands. */
export class WebConnection {
  private socket: WebSocket | null = null;
  private pending = new Map<string, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private listeners = new Set<(event: PublicEvent) => void>();
  private generation = 0;
  private ready = false;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private lastActivity = 0;
  constructor(private onClose: () => void) {}
  subscribe(listener: (event: PublicEvent) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  async connect(): Promise<Record<string, unknown>> {
    this.close();
    const generation = this.generation;
    const socket = new WebSocket(new URL("/api/ws", location.href).href.replace(/^http/, "ws"));
    this.socket = socket;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { reject(new ConnectionError("连接确认超时")); socket.close(); }, 10000);
      socket.onmessage = event => {
        if (generation !== this.generation) return;
        let message: unknown;
        try { message = JSON.parse(String(event.data)); } catch { socket.close(); return; }
        if (!isRecord(message)) { socket.close(); return; }
        this.lastActivity = Date.now();
        if (message.type === "ready") {
          if (message.protocol !== 1 || typeof message.instance_id !== "string" || !isRecord(message.device)) {
            clearTimeout(timer); reject(new ConnectionError("客户端协议不兼容", false, "incompatible")); socket.close(); return;
          }
          clearTimeout(timer);
          this.ready = true;
          this.heartbeat = setInterval(() => {
            if (Date.now() - this.lastActivity > 65000) { socket.close(); return; }
            if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "ping" }));
          }, 25000);
          resolve(message);
          return;
        }
        if (message.type === "pong") return;
        if (message.type === "event" && typeof message.method === "string" && isRecord(message.payload)) {
          const value: PublicEvent = { type: "event", method: message.method, payload: message.payload,
            epoch: typeof message.epoch === "string" ? message.epoch : undefined,
            watermark: typeof message.watermark === "number" ? message.watermark : undefined,
            connection_id: typeof message.connection_id === "string" ? message.connection_id : undefined };
          for (const listener of this.listeners) listener(value);
          return;
        }
        const id = typeof message.id === "string" ? message.id : "";
        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id); clearTimeout(pending.timer);
        if (isRecord(message.error)) pending.reject(new ConnectionError(String(message.error.message ?? "请求失败"),
          !["invalid_request", "chat_busy", "unauthorized", "forbidden"].includes(String(message.error.code)), String(message.error.code ?? "request")));
        else if (isRecord(message.payload)) pending.resolve(message.payload);
        else pending.reject(new ConnectionError("响应格式无效", true));
      };
      socket.onerror = () => { if (!this.ready) { clearTimeout(timer); reject(new ConnectionError("连接失败")); } };
      socket.onclose = () => {
        clearTimeout(timer);
        if (generation !== this.generation) return;
        this.ready = false; this.stopHeartbeat(); this.rejectPending();
        reject(new ConnectionError("连接已关闭")); this.onClose();
      };
    });
  }
  request(method: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (!this.ready || this.socket?.readyState !== WebSocket.OPEN) return Promise.reject(new ConnectionError("连接未就绪"));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new ConnectionError("请求结果尚未确认", true)); }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      try { this.socket!.send(JSON.stringify({ id, method, payload })); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  private rejectPending() { for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(new ConnectionError("连接中断，结果尚未确认", true)); } this.pending.clear(); }
  private stopHeartbeat() { if (this.heartbeat !== null) clearInterval(this.heartbeat); this.heartbeat = null; }
  close() { this.generation++; this.ready = false; this.stopHeartbeat(); this.socket?.close(); this.socket = null; this.rejectPending(); }
}
/** Only same-origin authenticated business endpoints are fetched. */
export async function publicJson(path: string, options?: RequestInit): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(path, { ...options, credentials: "same-origin", cache: "no-store" });
  } catch (error) {
    if (error instanceof TypeError) throw new ConnectionError("暂时无法连接电脑后端，请检查网络或稍后重试");
    throw error;
  }
  if (!response.ok) throw new ConnectionError(response.status === 401 ? "设备未配对或授权已撤销" : response.status === 502 || response.status === 503 ? "电脑后端暂时不可达" : `请求失败（${response.status}）`, false, response.status === 401 ? "unauthorized" : "http");
  return response.json();
}
/** Release only unsubmitted upload references; forgetting a preview cannot send a message. */
export async function discardUploads(refs: string[], media?: Map<string, ClientMedia>): Promise<void> {
  await Promise.all(refs.map(async id => {
    const response = await fetch(`/api/uploads/${encodeURIComponent(id)}`, { method: "DELETE", credentials: "same-origin" });
    if (!response.ok && response.status !== 404 && response.status !== 401) throw new Error("移除附件失败");
    media?.delete(id);
  }));
}
/** Upload images before chat submission; cancel and partial failure release staging refs. */
export async function uploadImages(roleId: string, files: File[], media: Map<string, ClientMedia>, signal?: AbortSignal): Promise<string[]> {
  if (files.length > 8) throw new Error("每次最多选择 8 张图片");
  const ids: string[] = [];
  try {
    for (const file of files) {
      if (!file.type.startsWith("image/") || file.size > 16 * 1024 * 1024) throw new Error("请选择不超过 16 MB 的图片");
      const result = await publicJson(`/api/uploads?role_id=${encodeURIComponent(roleId)}&name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "Content-Type": file.type }, body: file, signal });
      const item = result.media;
      if (typeof result.upload_id !== "string" || !isRecord(item) || typeof item.url !== "string" || typeof item.mime_type !== "string" || typeof item.name !== "string" || typeof item.kind !== "string") throw new Error("上传响应无效");
      const descriptor = { url: item.url, mime_type: item.mime_type, name: item.name, kind: item.kind };
      media.set(result.upload_id, descriptor); media.set(item.url, descriptor); ids.push(result.upload_id);
    }
    return ids;
  } catch (error) { await discardUploads(ids, media); throw error; }
}
