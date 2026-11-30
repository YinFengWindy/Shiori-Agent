import type { BridgeEvent } from "@yinfengwindy/shiori-sdk/contract";
import type { BridgeResponse } from "./shared.js";
import { bridgeTimeoutPolicy } from "./bridgeTimeoutPolicy.js";

/** Private parent-process bootstrap data; never forward this frame to a renderer. */
export type BridgeEndpoint = { url: string; token: string; protocol: 1 };

/** Validates the loopback endpoint before sending its process secret anywhere. */
export function parseBridgeEndpoint(frame: unknown): BridgeEndpoint {
  if (!frame || typeof frame !== "object" || !("type" in frame) || frame.type !== "event"
    || !("method" in frame) || frame.method !== "bridge.listening"
    || !("payload" in frame) || !frame.payload || typeof frame.payload !== "object") {
    throw new Error("Invalid bridge startup frame");
  }
  const payload = frame.payload;
  if (!("url" in payload) || typeof payload.url !== "string"
    || !("token" in payload) || typeof payload.token !== "string" || !payload.token
    || !("protocol" in payload) || payload.protocol !== 1) {
    throw new Error("Unsupported bridge startup protocol");
  }
  let url: URL;
  try { url = new URL(payload.url); } catch { throw new Error("Invalid bridge endpoint"); }
  if (url.protocol !== "ws:" || url.hostname !== "127.0.0.1" || !url.port
    || url.pathname !== "/bridge" || url.search || url.hash || url.username || url.password) {
    throw new Error("Bridge endpoint must be a private loopback WebSocket");
  }
  return { url: url.href, token: payload.token, protocol: 1 };
}

type Callbacks = {
  receive(frame: BridgeResponse | BridgeEvent): void;
  disconnected(): void;
  reconnected(): void;
};

/** One reconnecting socket to an owned backend; never queues or replays RPCs. */
export class BridgeWebSocket {
  private endpoint: BridgeEndpoint | null = null;
  private socket: WebSocket | null = null;
  private authenticated = false;
  private connectedBefore = false;
  private closed = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private handshakeTimer: NodeJS.Timeout | null = null;
  private readonly startupTimer: NodeJS.Timeout;
  private readonly initialReady: Promise<void>;
  private resolveReady!: () => void;
  private rejectReady!: (error: Error) => void;

  constructor(private readonly callbacks: Callbacks) {
    this.initialReady = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    // The process may fail before start() begins awaiting the handshake.
    void this.initialReady.catch(() => undefined);
    this.startupTimer = setTimeout(() => {
      this.rejectReady(new Error("Bridge WebSocket startup timed out"));
      this.close();
    }, bridgeTimeoutPolicy.startup);
    this.startupTimer.unref();
  }

  /** Accepts the single private bootstrap frame from the child stdout pipe. */
  configure(frame: unknown): void {
    if (this.endpoint || this.closed) throw new Error("Unexpected bridge startup frame");
    this.endpoint = parseBridgeEndpoint(frame);
    this.connect();
  }

  /** Waits only for the initial authenticated connection, bounded by startup timeout. */
  waitUntilReady(): Promise<void> {
    return this.initialReady;
  }

  /** Writes an RPC once; a disconnected transport rejects it without retaining it. */
  send(text: string): void {
    if (this.closed || !this.authenticated || this.socket?.readyState !== WebSocket.OPEN) {
      throw new Error("Bridge WebSocket is disconnected");
    }
    this.socket.send(text);
  }

  /** Stops connection retries without changing the child process lifecycle. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.authenticated = false;
    clearTimeout(this.startupTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.handshakeTimer) clearTimeout(this.handshakeTimer);
    this.rejectReady(new Error("Bridge WebSocket closed"));
    this.socket?.close();
    this.socket = null;
  }

  private connect(): void {
    if (this.closed || !this.endpoint) return;
    const endpoint = this.endpoint;
    const socket = new WebSocket(endpoint.url);
    this.socket = socket;
    this.authenticated = false;
    this.handshakeTimer = setTimeout(() => socket.close(), 10_000);
    this.handshakeTimer.unref();
    socket.addEventListener("open", () => {
      if (this.closed || this.socket !== socket) return;
      socket.send(JSON.stringify({ type: "auth", token: endpoint.token }));
    });
    socket.addEventListener("message", (event) => {
      if (this.closed || this.socket !== socket) return;
      let frame: unknown;
      try {
        if (typeof event.data !== "string") throw new Error("Expected JSON text");
        frame = JSON.parse(event.data);
      } catch {
        socket.close(1002, "Invalid bridge frame");
        return;
      }
      if (!frame || typeof frame !== "object" || !("type" in frame)) {
        socket.close(1002, "Invalid bridge frame");
        return;
      }
      if (!this.authenticated) {
        if (frame.type !== "ready" || !("protocol" in frame) || frame.protocol !== 1) {
          socket.close(1002, "Invalid bridge handshake");
          return;
        }
        this.authenticated = true;
        if (this.handshakeTimer) clearTimeout(this.handshakeTimer);
        clearTimeout(this.startupTimer);
        this.resolveReady();
        if (this.connectedBefore) this.callbacks.reconnected();
        this.connectedBefore = true;
        return;
      }
      if ((frame.type !== "response" && frame.type !== "event")
        || !("id" in frame) || typeof frame.id !== "string"
        || !("method" in frame) || typeof frame.method !== "string") {
        socket.close(1002, "Invalid bridge frame");
        return;
      }
      this.callbacks.receive(frame as BridgeResponse | BridgeEvent);
    });
    // Error details can include implementation-specific network data; close is
    // the single path that settles RPCs and retries the authenticated socket.
    socket.addEventListener("error", () => socket.close());
    socket.addEventListener("close", () => {
      if (this.closed || this.socket !== socket) return;
      if (this.handshakeTimer) clearTimeout(this.handshakeTimer);
      const wasReady = this.authenticated;
      this.authenticated = false;
      this.socket = null;
      if (wasReady) this.callbacks.disconnected();
      this.reconnectTimer = setTimeout(() => this.connect(), 250);
      this.reconnectTimer.unref();
    });
  }
}
