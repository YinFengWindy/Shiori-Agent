import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import type { BridgeEvent } from "@yinfengwindy/shiori-sdk/contract";
import type { BridgeRequest, BridgeResponse } from "./shared.js";
import type { DesktopBridgeCommand } from "../runtimePaths.js";
import { bridgeRequestTimeoutMs, bridgeTimeoutPolicy } from "./bridgeTimeoutPolicy.js";
import { BridgeWebSocket } from "./bridgeWebSocket.js";
import type { NativeHostSupervisor } from "./nativeHostSupervisor.js";

const BRIDGE_START_RETRY_DELAY_MS = 250;

type PendingRequest = {
  id: string;
  method: string;
  resolve(response: BridgeResponse): void;
};

type BridgeProcessSession = {
  child: ChildProcessWithoutNullStreams;
  pending: Map<string, PendingRequest>;
  stderrChunks: string[];
  stdoutBuffer: string;
  startPromise: Promise<void>;
  stopPromise: Promise<void> | null;
  writeTail: Promise<void>;
  stopRequested: boolean;
  exited: boolean;
  exitEmitted: boolean;
  exitPromise: Promise<void>;
  resolveExit(): void;
  transport: BridgeWebSocket | null;
};

export class DesktopBridgeClient extends EventEmitter {
  private session: BridgeProcessSession | null = null;
  private lastError: string | null = null;
  private nativeHost: NativeHostSupervisor | undefined;

  constructor(private readonly command: DesktopBridgeCommand) {
    super();
  }

  /** Binds the real parent before the first child starts; never exposed over renderer IPC. */
  setNativeHost(host: NativeHostSupervisor): void {
    if (this.session || this.nativeHost) throw new Error("Native parent already initialized");
    this.nativeHost = host;
  }

  /** Exposes the authenticated socket identity to renderers that mounted after ready. */
  getConnectionIdentity() {
    return this.session?.transport?.connectionIdentity() ?? null;
  }

  private cleanupStaleBridgeProcesses(): void {
    if (process.platform !== "win32") {
      return;
    }
    const result = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq ${process.pid} -and $_.CommandLine -like '*${this.command.args[0]}*bridge*' } | Select-Object -ExpandProperty ProcessId`,
      ],
      { encoding: "utf-8" },
    );
    if (result.status !== 0 || !result.stdout.trim()) {
      return;
    }
    for (const rawPid of result.stdout.split(/\r?\n/)) {
      const pid = Number(rawPid.trim());
      if (Number.isFinite(pid) && pid > 0) {
        this.killProcessTree(pid);
      }
    }
  }

  private killProcessTree(pid: number): void {
    if (!Number.isFinite(pid) || pid <= 0) {
      return;
    }
    if (process.platform === "win32") {
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
      });
      return;
    }
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // The process may already have completed its graceful shutdown.
    }
  }

  private createBridgeExitResponse(id: string, method: string, message: string): BridgeResponse {
    return {
      id,
      type: "response",
      method,
      payload: {},
      error: { code: "bridge_exit", message: "本地服务连接已中断，请等待重新连接", details: { detail: message, outcome: "unknown" } },
    };
  }

  private resolveSessionPending(session: BridgeProcessSession, message: string): void {
    for (const pending of session.pending.values()) {
      pending.resolve(this.createBridgeExitResponse(pending.id, pending.method, message));
    }
    session.pending.clear();
  }

  private invokeTimeoutMs(method: string, requestedTimeoutMs?: number): number | null {
    return bridgeRequestTimeoutMs(method, requestedTimeoutMs);
  }

  private gracefulStopTimeoutMs(): number {
    return bridgeTimeoutPolicy.gracefulStop;
  }

  private forcedStopTimeoutMs(): number {
    return bridgeTimeoutPolicy.forcedStop;
  }

  private reportSessionFailure(
    session: BridgeProcessSession,
    message: string,
    { kill = false }: { kill?: boolean } = {},
  ): void {
    session.stderrChunks.push(message);
    this.resolveSessionPending(session, message);
    if (this.session === session) {
      this.lastError = message;
    }
    if (!session.exitEmitted) {
      session.exitEmitted = true;
      this.emit("exit", message);
    }
    if (kill) {
      const pid = session.child.pid;
      if (pid) {
        this.killProcessTree(pid);
      }
    }
  }

  private completeSessionExit(
    session: BridgeProcessSession,
    code: number | null,
    processError?: Error,
  ): void {
    if (session.exited) {
      return;
    }
    session.exited = true;
    session.transport?.close();
    const stderr = session.stderrChunks.join("").trim();
    const message = processError?.message
      || stderr
      || (session.stopRequested ? "bridge stopped" : `bridge exited with code ${code}`);
    this.resolveSessionPending(session, message);
    if (this.session === session) {
      this.session = null;
      this.lastError = message;
    }
    if ((!session.stopRequested || (code ?? 0) !== 0) && !session.exitEmitted) {
      session.exitEmitted = true;
      this.emit("exit", message);
    }
    session.resolveExit();
    session.child.removeAllListeners();
  }

  private consumeStdout(session: BridgeProcessSession, chunk: Buffer): void {
    session.stdoutBuffer += chunk.toString("utf-8");
    while (true) {
      const index = session.stdoutBuffer.indexOf("\n");
      if (index < 0) {
        return;
      }
      const line = session.stdoutBuffer.slice(0, index).trim();
      session.stdoutBuffer = session.stdoutBuffer.slice(index + 1);
      if (!line) {
        continue;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
        if (session.transport) {
          session.transport.configure(parsed);
          continue;
        }
      } catch {
        // A bootstrap line can contain a process secret. Never include raw stdout
        // in errors, logs or events forwarded to a renderer.
        this.reportSessionFailure(session, "bridge emitted an invalid protocol frame", { kill: true });
        return;
      }
      this.receiveFrame(session, parsed as BridgeResponse | BridgeEvent);
    }
  }

  private receiveFrame(session: BridgeProcessSession, frame: BridgeResponse | BridgeEvent): void {
    if (this.session !== session || session.stopRequested || session.exited) return;
    if (frame.type === "event") {
      this.emit("event", frame);
    } else {
      session.pending.get(frame.id)?.resolve(frame);
    }
  }

  private createSession(child: ChildProcessWithoutNullStreams): BridgeProcessSession {
    let resolveExit!: () => void;
    const exitPromise = new Promise<void>((resolvePromise) => {
      resolveExit = resolvePromise;
    });
    const session: BridgeProcessSession = {
      child,
      pending: new Map(),
      stderrChunks: [],
      stdoutBuffer: "",
      startPromise: Promise.resolve(),
      stopPromise: null,
      writeTail: Promise.resolve(),
      stopRequested: false,
      exited: false,
      exitEmitted: false,
      exitPromise,
      resolveExit,
      transport: null,
    };
    const transportArgument = this.command.args.indexOf("--transport");
    if (transportArgument >= 0 && this.command.args[transportArgument + 1] === "websocket") {
      session.transport = new BridgeWebSocket({
        receive: (frame) => this.receiveFrame(session, frame),
        disconnected: () => {
          if (this.session !== session || session.stopRequested || session.exited) return;
          const message = "本地服务连接已中断，正在重新连接";
          this.lastError = message;
          this.resolveSessionPending(session, message);
          this.emit("exit", message);
        },
        reconnected: (identity) => {
          if (this.session !== session || session.stopRequested || session.exited) return;
          this.lastError = null;
          this.emit("event", { id: "bridge-ready", type: "event", method: "bridge.ready", payload: identity });
        },
      }, this.nativeHost);
    }
    return session;
  }

  private attachSessionListeners(session: BridgeProcessSession): void {
    session.child.stdout.on("data", (chunk: Buffer) => {
      this.consumeStdout(session, chunk);
    });
    session.child.stderr.on("data", (chunk: Buffer) => {
      session.stderrChunks.push(chunk.toString("utf-8"));
    });
    session.child.once("error", (error) => {
      this.completeSessionExit(session, null, error);
    });
    session.child.once("exit", (code) => {
      this.completeSessionExit(session, code);
    });
  }

  private async waitUntilReady(session: BridgeProcessSession): Promise<void> {
    await session.transport?.waitUntilReady();
    const deadline = Date.now() + bridgeTimeoutPolicy.startup;
    let lastError = "bridge health check failed";
    while (Date.now() < deadline) {
      if (this.session !== session || session.exited) {
        throw new Error(this.lastError || "bridge exited during startup");
      }
      const response = await this.invoke({ method: "health", payload: {} }, true);
      if (!response.error && response.payload?.ok === true) {
        this.emit("event", { id: "bridge-ready", type: "event", method: "bridge.ready", payload: session.transport?.connectionIdentity() ?? {} });
        return;
      }
      lastError = response.error?.message || lastError;
      if (response.error?.code === "bridge_exit") {
        throw new Error(lastError);
      }
      await new Promise<void>((resolvePromise) => {
        setTimeout(resolvePromise, BRIDGE_START_RETRY_DELAY_MS);
      });
    }
    throw new Error(lastError);
  }

  start(): Promise<void> {
    const existing = this.session;
    if (existing) {
      if (existing.stopRequested && existing.stopPromise) {
        return existing.stopPromise.then(() => this.start());
      }
      return existing.startPromise;
    }
    this.cleanupStaleBridgeProcesses();
    this.lastError = null;
    if (!existsSync(this.command.executable)) {
      throw new Error(`Python bridge runtime not found: ${this.command.executable}`);
    }
    const child = spawn(this.command.executable, this.command.args, {
      cwd: this.command.cwd,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const session = this.createSession(child);
    this.session = session;
    this.attachSessionListeners(session);
    session.startPromise = (async () => {
      await new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 200));
      await this.waitUntilReady(session);
    })().catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      this.reportSessionFailure(session, message);
      void this.stopSession(session);
      throw error;
    });
    return session.startPromise;
  }

  private enqueueWrite(
    session: BridgeProcessSession,
    id: string,
    text: string,
  ): Promise<void> {
    const write = session.writeTail.then(async () => {
      if (!session.pending.has(id)) {
        return;
      }
      const child = session.child;
      if (
        this.session !== session
        || session.stopRequested
        || child.killed
        || child.exitCode !== null
        || child.stdin.destroyed
        || child.stdin.writable === false
        || child.stdin.writableEnded
      ) {
        throw new Error(this.lastError || "bridge stopped");
      }
      if (session.transport) {
        session.transport.send(text);
        return;
      }
      await new Promise<void>((resolveWrite, rejectWrite) => {
        child.stdin.write(text, (error?: Error | null) => {
          if (error) {
            rejectWrite(error);
            return;
          }
          resolveWrite();
        });
      });
    });
    session.writeTail = write.catch(() => undefined);
    return write;
  }

  async invoke(request: Omit<BridgeRequest, "id">, skipReady = false): Promise<BridgeResponse> {
    if (!this.session) {
      await this.start();
    }
    let session = this.session;
    if (session && !skipReady) {
      await session.startPromise;
      session = this.session;
    }
    if (!session || session.stopRequested) {
      return this.createBridgeExitResponse(
        "bridge-exit",
        request.method,
        this.lastError || "bridge stopped",
      );
    }

    const timeoutMs = this.invokeTimeoutMs(request.method, request.timeoutMs);
    const id = randomUUID();
    const payload: BridgeRequest = { id, method: request.method, payload: request.payload };
    const text = JSON.stringify(payload) + (session.transport ? "" : "\n");
    return await new Promise<BridgeResponse>((resolvePromise) => {
      let settled = false;
      let timeout: NodeJS.Timeout | null = null;
      const resolveOnce = (response: BridgeResponse): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timeout) {
          clearTimeout(timeout);
        }
        session.pending.delete(id);
        resolvePromise(response);
      };
      session.pending.set(id, { id, method: request.method, resolve: resolveOnce });
      // A settings transaction can wait for existing work to drain. Its actual
      // response or process exit settles the operation without a false timeout.
      if (timeoutMs !== null) {
        timeout = setTimeout(() => {
          resolveOnce({
            id,
            type: "response",
            method: request.method,
            payload: {},
            error: {
              code: "bridge_timeout",
              message: "请求超时，请稍后重试",
              details: { detail: `bridge request timed out after ${timeoutMs}ms`, outcome: "unknown" },
            },
          });
        }, timeoutMs);
        timeout.unref();
      }
      void this.enqueueWrite(session, id, text).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        resolveOnce({
          id,
          type: "response",
          method: request.method,
          payload: {},
          error: { code: "bridge_write_failed", message: "请求未能传递到本地服务，请重试", details: { detail: message } },
        });
      });
    });
  }

  private stopSession(session: BridgeProcessSession): Promise<void> {
    if (session.stopPromise) {
      return session.stopPromise;
    }
    session.stopRequested = true;
    session.transport?.close();
    const message = "bridge stopped";
    this.lastError = message;
    this.resolveSessionPending(session, message);
    session.stopPromise = (async () => {
      if (!session.child.stdin.destroyed && !session.child.stdin.writableEnded) {
        session.child.stdin.end();
      }
      const graceful = await this.waitForSessionExit(session, this.gracefulStopTimeoutMs());
      if (!graceful && !session.exited) {
        const pid = session.child.pid;
        if (pid) {
          this.killProcessTree(pid);
        }
        await this.waitForSessionExit(session, this.forcedStopTimeoutMs());
      }
      if (this.session === session) {
        this.session = null;
      }
    })();
    return session.stopPromise;
  }

  private async waitForSessionExit(
    session: BridgeProcessSession,
    timeoutMs: number,
  ): Promise<boolean> {
    if (session.exited) {
      return true;
    }
    return await new Promise<boolean>((resolvePromise) => {
      let settled = false;
      const resolveOnce = (exited: boolean): void => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timeout);
        resolvePromise(exited);
      };
      const timeout = setTimeout(() => resolveOnce(false), timeoutMs);
      timeout.unref();
      void session.exitPromise.then(() => resolveOnce(true));
    });
  }

  stop(): Promise<void> {
    const session = this.session;
    if (!session) {
      return Promise.resolve();
    }
    return this.stopSession(session);
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  isRunning(): boolean {
    const session = this.session;
    return Boolean(
      session
      && !session.stopRequested
      && !session.child.killed
      && session.child.exitCode === null,
    );
  }

  getLastError(): string | null {
    return this.lastError;
  }
}
