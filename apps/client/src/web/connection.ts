import type { ClientEvent } from "../api/clientDecoder";
import { isRecord } from "../shared/isRecord";
import { ClientApiError, decodeClientEvent } from "../api/clientApi";
import { CLIENT_API_VERSION, type ClientMethod, type ClientRequestMap } from "../api/requests.generated";

export type PublicEvent = ClientEvent;
// These real owners may drain accepted work before replying. Read/query calls
// retain the ordinary deadline; socket closure still yields unknown, never replay.
const acceptedOperations = new Set<ClientMethod>([
  "settings.apply", "chat.context.compact", "accounts.delete", "roles.delete",
  "plugin.config.patch", "plugins.enable", "plugins.trust.confirm", "plugins.packages.preview",
  "plugins.packages.confirm", "plugins.packages.cancel", "plugins.packages.uninstall",
  "remote.configure", "remote.devices.revoke", "diagnostics.export",
  "instance.host.update.check", "instance.host.update.install", "instance.host.backend.restart", "instance.host.application.relaunch",
]);
/** Own one authenticated socket. A new connection never replays pending commands. */
export class WebConnection {
  private socket: WebSocket | null = null;
  private pending = new Map<string, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void; timer?: ReturnType<typeof setTimeout> }>();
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
      const timer = setTimeout(() => { reject(new ClientApiError("连接确认超时", "connection", "rejected")); socket.close(); }, 10000);
      socket.onmessage = event => {
        if (generation !== this.generation) return;
        let message: unknown;
        try { message = JSON.parse(String(event.data)); } catch { socket.close(); return; }
        if (!isRecord(message)) { socket.close(); return; }
        this.lastActivity = Date.now();
        if (message.type === "ready") {
          if (message.protocol !== 1 || message.client_api_version !== CLIENT_API_VERSION
            || typeof message.instance_id !== "string" || !isRecord(message.device)
            || typeof message.connection_id !== "string" || !message.connection_id
            || typeof message.epoch !== "string" || !message.epoch) {
            clearTimeout(timer); reject(new ClientApiError("客户端协议不兼容", "incompatible", "rejected")); socket.close(); return;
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
        if (message.type === "event") {
          try {
            const value = decodeClientEvent(message);
            if (value) for (const listener of this.listeners) listener(value);
          } catch { socket.close(); }
          return;
        }
        const id = typeof message.id === "string" ? message.id : "";
        const pending = this.pending.get(id);
        if (!pending) return;
        this.pending.delete(id); clearTimeout(pending.timer);
        pending.resolve(message);
      };
      socket.onerror = () => { if (!this.ready) { clearTimeout(timer); reject(new ClientApiError("连接失败", "connection", "rejected")); } };
      socket.onclose = () => {
        clearTimeout(timer);
        if (generation !== this.generation) return;
        this.ready = false; this.stopHeartbeat(); this.rejectPending();
        reject(new ClientApiError("连接已关闭", "connection", "rejected")); this.onClose();
      };
    });
  }
  request<M extends ClientMethod>(method: M, payload: ClientRequestMap[M]): Promise<Record<string, unknown>> {
    if (!this.ready || this.socket?.readyState !== WebSocket.OPEN) return Promise.reject(new ClientApiError("连接未就绪", "connection", "rejected"));
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      // Accepted settings, compaction or account cleanup can outlive a read deadline. A transport closure
      // ends our wait as unknown; elapsed wall time never establishes rejection.
      const timer = acceptedOperations.has(method) ? undefined
        : setTimeout(() => { this.pending.delete(id); reject(new ClientApiError("请求结果尚未确认", "connection")); }, 30000);
      this.pending.set(id, { resolve, reject, timer });
      try { this.socket!.send(JSON.stringify({ id, method, payload })); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }
  private rejectPending() { for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(new ClientApiError("连接中断，结果尚未确认", "connection")); } this.pending.clear(); }
  private stopHeartbeat() { if (this.heartbeat !== null) clearInterval(this.heartbeat); this.heartbeat = null; }
  close() { this.generation++; this.ready = false; this.stopHeartbeat(); this.socket?.close(); this.socket = null; this.rejectPending(); }
}
/** Only same-origin authenticated business endpoints are fetched. */
export async function publicJson(path: string, options?: RequestInit): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(path, { ...options, credentials: "same-origin", cache: "no-store" });
  } catch (error) {
    if (error instanceof TypeError) throw new ClientApiError("暂时无法连接电脑后端，请检查网络或稍后重试", "connection");
    throw error;
  }
  if (!response.ok) throw new ClientApiError(response.status === 401 ? "设备未配对或授权已撤销" : response.status === 502 || response.status === 503 ? "电脑后端暂时不可达" : `请求失败（${response.status}）`, response.status === 401 ? "unauthorized" : "http", response.status === 401 ? "rejected" : "unknown");
  return response.json();
}
