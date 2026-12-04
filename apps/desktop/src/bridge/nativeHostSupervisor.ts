import type { DesktopUpdateController } from "../updateController.js";
import { NATIVE_LIMITS, type ClientHostOutcome, type ClientHostUpdateSnapshot, type NativeDiagnosticResult, type NativeFailureReply, type NativeHostDescriptor, type NativeIncomingFrame, type NativeRequest, type NativeState } from "./nativeProtocol.generated.js";

/** Server-issued connection identity; accepted work belongs to the main epoch, not this lease. */
export type NativeConnectionIdentity = Omit<NativeState, "type" | "snapshot">;
type Mutation = Extract<NativeRequest, { operation_id: string }>;
type Entry = {
  action: Mutation["action"];
  fingerprint: string;
  outcome: ClientHostOutcome;
  pending: boolean;
  check?: Promise<ClientHostUpdateSnapshot>;
};
type Connection = { identity: NativeConnectionIdentity; send: (frame: NativeIncomingFrame) => void; live: boolean };

/** Actual main owners only; no renderer, arbitrary IPC or method dispatch is accepted. */
export type NativeHostOwners = {
  hostEpoch: string;
  updater: DesktopUpdateController;
  restartBackend(): Promise<void>;
  relaunchApplication(): void;
  collectDiagnostics(): NativeDiagnosticResult;
};

/** Retains accepted operations across backend restart while fencing every transport lease. */
export class NativeHostSupervisor {
  private connection: Connection | null = null;
  private readonly operations = new Map<string, Entry>();
  private destructive: Entry | null = null;
  private active = 0;
  private readonly queue: Array<{ connection: Connection; request: NativeRequest }> = [];
  private readonly unsubscribe: () => void;
  readonly hostEpoch: string;
  readonly descriptor: NativeHostDescriptor;

  constructor(private readonly owners: NativeHostOwners) {
    this.hostEpoch = owners.hostEpoch;
    this.descriptor = {
      platform: "win32", version: owners.updater.getState().currentVersion,
      capabilities: ["backend.restart", "application.relaunch", "diagnostics.collect",
        ...(owners.updater.getState().phase === "unsupported" ? [] : ["update.check", "update.install"] as const)],
    };
    this.unsubscribe = owners.updater.subscribe(() => {
      const active = this.destructive, update = owners.updater.getState();
      // A late installer error can leave this same application alive. Its
      // real updater failure ends the handoff; a user may confirm a new retry.
      if (active?.action === "update.install" && update.phase === "error" && update.errorPhase === "installing") {
        active.outcome = { operation_id: active.outcome.operation_id, outcome: "unknown", error_code: "host_action_failed" };
        active.pending = false;
        this.destructive = null;
      }
      this.publishState();
    });
  }

  /** Safe projection from the real updater, excluding technical errors and URLs. */
  snapshot(): ClientHostUpdateSnapshot {
    const state = this.owners.updater.getState();
    const phase = state.errorPhase ?? null;
    return {
      host_epoch: this.hostEpoch, revision: state.revision,
      current_version: state.currentVersion, latest_version: state.latestVersion,
      phase: state.phase, progress: state.progress, error_phase: phase,
      error_code: state.phase !== "error" ? null : phase === "installing" ? "update_install_failed"
        : phase === "downloading" ? "update_download_failed" : "update_check_failed",
    };
  }

  /** Attaches one authenticated current lease; closing an older socket cannot clear its replacement. */
  attach(identity: NativeConnectionIdentity, send: Connection["send"]) {
    if (identity.host_epoch !== this.hostEpoch) throw new Error("Native host epoch changed");
    if (this.connection) this.connection.live = false;
    const connection: Connection = { identity, send, live: true };
    this.connection = connection;
    this.dropClosedQueue();
    this.publishState();
    return {
      receive: (request: NativeRequest) => {
        if (!connection.live || this.connection !== connection) return;
        if (Object.entries(identity).some(([key, value]) => request[key as keyof NativeConnectionIdentity] !== value)) {
          this.failure(connection, request, "host_changed");
          return;
        }
        if (this.queue.length >= NATIVE_LIMITS.queue) { this.failure(connection, request, "host_busy"); return; }
        this.queue.push({ connection, request });
        this.pump();
      },
      close: () => {
        connection.live = false;
        this.dropClosedQueue();
        if (this.connection === connection) this.connection = null;
      },
    };
  }

  private dropClosedQueue(): void {
    for (let index = this.queue.length - 1; index >= 0; index -= 1) {
      if (!this.queue[index].connection.live) this.queue.splice(index, 1);
    }
  }

  private pump(): void {
    while (this.queue.length && this.active < NATIVE_LIMITS.pending) {
      const { connection, request } = this.queue.shift()!;
      if (!connection.live || this.connection !== connection) continue;
      this.active += 1;
      void this.handle(connection, request).catch(() => this.failure(connection, request, "host_action_failed"))
        .finally(() => { this.active -= 1; this.pump(); });
    }
  }

  /** Releases observers on whole-application exit, never on backend reconnection. */
  dispose(): void {
    this.unsubscribe();
    if (this.connection) this.connection.live = false;
    this.connection = null;
    this.queue.length = 0;
  }

  private publishState(): void {
    const connection = this.connection;
    if (connection) this.send(connection, { ...connection.identity, type: "native.state", snapshot: this.snapshot() });
  }

  private send(connection: Connection, frame: NativeIncomingFrame): void {
    if (!connection.live || this.connection !== connection) return;
    try { connection.send(frame); } catch { /* Lost ACK never rolls back accepted work or triggers replay. */ }
  }

  private envelope(connection: Connection, request: NativeRequest) {
    return { ...connection.identity, type: "native.reply" as const, request_id: request.request_id };
  }

  private failure(connection: Connection, request: NativeRequest, error: NativeFailureReply["error_code"]): void {
    this.send(connection, { ...this.envelope(connection, request), action: request.action, error_code: error,
      ...("operation_id" in request ? { caller_scope: request.caller_scope, operation_id: request.operation_id, fingerprint: request.fingerprint }
        : request.action === "operation.read" ? request.params : {}),
    });
  }

  private key(scope: string, operation: string): string { return JSON.stringify([scope, operation]); }

  private reserve(request: Mutation): Entry | null {
    if (this.operations.size >= NATIVE_LIMITS.memo) {
      const terminal = [...this.operations].find(([, entry]) => !entry.pending);
      if (!terminal) return null;
      this.operations.delete(terminal[0]);
    }
    const entry: Entry = { action: request.action, fingerprint: request.fingerprint, pending: true,
      outcome: { operation_id: request.operation_id, outcome: "accepted" } };
    this.operations.set(this.key(request.caller_scope, request.operation_id), entry);
    return entry;
  }

  private replyAction(connection: Connection, request: Exclude<Mutation, { action: "update.check" }>, entry: Entry): void {
    this.send(connection, { ...this.envelope(connection, request), action: request.action,
      caller_scope: request.caller_scope, operation_id: request.operation_id, fingerprint: request.fingerprint, result: { ...entry.outcome } });
  }

  private async handle(connection: Connection, request: NativeRequest): Promise<void> {
    if (request.action === "host.status") {
      this.send(connection, { ...this.envelope(connection, request), action: request.action, result: this.snapshot() });
      return;
    }
    if (request.action === "diagnostics.collect") {
      this.send(connection, { ...this.envelope(connection, request), action: request.action, result: this.owners.collectDiagnostics() });
      return;
    }
    if (request.action === "operation.read") {
      const entry = this.operations.get(this.key(request.params.caller_scope, request.params.operation_id));
      this.send(connection, { ...this.envelope(connection, request), action: request.action, ...request.params,
        result: entry ? { ...entry.outcome } : { operation_id: request.params.operation_id, outcome: "unknown" } });
      return;
    }
    // Memo lookup precedes current update-version/state checks. An exact old
    // operation remains recoverable after a new download or backend epoch.
    let entry = this.operations.get(this.key(request.caller_scope, request.operation_id));
    if (entry) {
      if (entry.action !== request.action || entry.fingerprint !== request.fingerprint) {
        this.failure(connection, request, "operation_conflict"); return;
      }
    } else {
      if (request.action !== "update.check" && this.destructive) { this.failure(connection, request, "host_busy"); return; }
      if (request.action === "update.install") {
        const update = this.owners.updater.getState();
        if (request.params.expected_version !== update.latestVersion) { this.failure(connection, request, "version_changed"); return; }
        if (update.phase !== "downloaded" && !(update.phase === "error" && update.errorPhase === "installing")) {
          this.failure(connection, request, "host_busy"); return;
        }
      }
      entry = this.reserve(request) ?? undefined;
      if (!entry) { this.failure(connection, request, "host_busy"); return; }
      if (request.action === "update.check") {
        const accepted = entry;
        accepted.check = this.owners.updater.check().then(() => {
          accepted.outcome = { operation_id: request.operation_id, outcome: "handed_off" };
          return this.snapshot();
        }, () => {
          accepted.outcome = { operation_id: request.operation_id, outcome: "unknown", error_code: "host_action_failed" };
          throw new Error("Native update check failed");
        }).finally(() => { accepted.pending = false; });
      } else {
        this.destructive = entry;
        this.replyAction(connection, request, entry);
        const accepted = entry;
        try {
          // No ACK wait or delay: accepted state is durable for this main
          // lifetime before the original lifecycle is called directly.
          const work = request.action === "backend.restart" ? this.owners.restartBackend()
            : request.action === "application.relaunch" ? this.owners.relaunchApplication()
              : this.owners.updater.install(request.params.expected_version);
          if (accepted.pending) accepted.outcome = { operation_id: request.operation_id, outcome: "handed_off" };
          // App relaunch/install hand off to process exit; a void return is
          // not completion. Keep their accepted slot until this main exits.
          if (request.action === "backend.restart") void Promise.resolve(work).catch(() => {
            accepted.outcome = { operation_id: request.operation_id, outcome: "unknown", error_code: "host_action_failed" };
          }).finally(() => { accepted.pending = false; if (this.destructive === accepted) this.destructive = null; });
        } catch {
          accepted.outcome = { operation_id: request.operation_id, outcome: "unknown", error_code: "host_action_failed" };
          accepted.pending = false;
          if (this.destructive === accepted) this.destructive = null;
        }
        return;
      }
    }
    if (request.action === "update.check") {
      const result = await entry.check;
      if (!result) { this.failure(connection, request, "host_action_failed"); return; }
      this.send(connection, { ...this.envelope(connection, request), action: request.action,
        caller_scope: request.caller_scope, operation_id: request.operation_id, fingerprint: request.fingerprint, result });
    } else this.replyAction(connection, request, entry);
  }
}
