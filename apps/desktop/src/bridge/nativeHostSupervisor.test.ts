import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { DesktopUpdateController } from "../updateController.js";
import { NativeHostSupervisor, type NativeConnectionIdentity } from "./nativeHostSupervisor.js";
import { collectNativeDiagnostics } from "./nativeHostDiagnostics.js";
import { parseNativeRequest, type NativeIncomingFrame } from "./nativeProtocol.generated.js";

const identity: NativeConnectionIdentity = { protocol: 1, backend_epoch: "backend-1", connection_id: "connection-1", lease_id: "lease-1", host_ref: "host-ref", host_epoch: "main-epoch" };
function request(target: NativeConnectionIdentity, operation: string, action = "backend.restart", extra: Record<string, unknown> = {}) {
  return parseNativeRequest({ ...target, type: "native.request", request_id: `request-${operation}`, caller_scope: "device:owner",
    operation_id: operation, fingerprint: "a".repeat(64), action, params: {}, ...extra });
}
function read(target: NativeConnectionIdentity, operation: string, scope = "device:owner") {
  return parseNativeRequest({ ...target, type: "native.request", request_id: `read-${operation}`, action: "operation.read", params: { caller_scope: scope, operation_id: operation } });
}
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
function fixture() {
  let finishRestart!: () => void;
  let restartCount = 0;
  const engine = Object.assign(new EventEmitter(), {
    autoDownload: false,
    checkForUpdates: async () => null,
    downloadUpdate: async () => [],
    quitAndInstall: () => undefined,
  });
  const updater = new DesktopUpdateController({ version: "1.0.0", engine, publish: () => undefined, onError: () => undefined });
  const supervisor = new NativeHostSupervisor({ hostEpoch: identity.host_epoch, updater,
    restartBackend: () => { restartCount += 1; return new Promise<void>((resolve) => { finishRestart = resolve; }); },
    relaunchApplication: () => undefined, collectDiagnostics: () => collectNativeDiagnostics({ isRunning: () => true }, updater),
  });
  return { engine, updater, supervisor, restartCount: () => restartCount, finishRestart: () => finishRestart(),
    dispose: () => { supervisor.dispose(); updater.dispose(); } };
}

test("accepted restart survives lost ACK and backend replacement without replay or cross-scope recovery", async () => {
  const f = fixture();
  const old = f.supervisor.attach(identity, () => { throw new Error("lost socket"); });
  try {
    old.receive(request(identity, "original"));
    assert.equal(f.restartCount(), 1);
    const current = { ...identity, backend_epoch: "backend-2", connection_id: "connection-2", lease_id: "lease-2" };
    const frames: NativeIncomingFrame[] = [];
    const channel = f.supervisor.attach(current, (frame) => frames.push(frame));
    old.close();
    channel.receive(read(current, "original"));
    channel.receive(request(current, "original"));
    channel.receive(read(current, "original", "device:other"));
    await settle();
    const replies = frames.filter((frame) => frame.type === "native.reply");
    assert.ok(replies.some((frame) => frame.action === "operation.read" && "result" in frame && frame.caller_scope === "device:owner" && frame.result.outcome === "handed_off"));
    assert.ok(replies.some((frame) => frame.action === "operation.read" && "result" in frame && frame.caller_scope === "device:other" && frame.result.outcome === "unknown"));
    assert.equal(f.restartCount(), 1);
    channel.receive(request(current, "original", "backend.restart", { fingerprint: "b".repeat(64) }));
    channel.receive(request(current, "second"));
    await settle();
    assert.ok(frames.some((frame) => "error_code" in frame && frame.error_code === "operation_conflict"));
    assert.ok(frames.some((frame) => "error_code" in frame && frame.error_code === "host_busy"));
    f.finishRestart();
    await settle();
    channel.receive(request(current, "second"));
    assert.equal(f.restartCount(), 2);
    f.finishRestart();
  } finally { f.dispose(); }
});

test("native install checks confirmed version and retains app-exit handoff as active work", async () => {
  const f = fixture(), frames: NativeIncomingFrame[] = [];
  let installs = 0;
  f.engine.quitAndInstall = () => { installs += 1; };
  const channel = f.supervisor.attach(identity, (frame) => frames.push(frame));
  try {
    f.engine.emit("update-downloaded", { version: "2.0.0" });
    channel.receive(request(identity, "old", "update.install", { params: { expected_version: "1.5.0" } }));
    assert.equal(installs, 0);
    assert.ok(frames.some((frame) => "error_code" in frame && frame.error_code === "version_changed"));
    channel.receive(request(identity, "install", "update.install", { params: { expected_version: "2.0.0" } }));
    await settle();
    channel.receive(request(identity, "another", "application.relaunch"));
    channel.receive(request(identity, "install", "update.install", { params: { expected_version: "2.0.0" } }));
    await settle();
    assert.equal(installs, 1);
    assert.ok(frames.some((frame) => "error_code" in frame && frame.error_code === "host_busy"));
    assert.ok(frames.some((frame) => frame.type === "native.reply" && frame.action === "update.install" && "result" in frame && frame.result.outcome === "handed_off"));
    f.engine.emit("error", new Error("late installer failure"));
    channel.receive(read(identity, "install"));
    channel.receive(request(identity, "retry-install", "update.install", { params: { expected_version: "2.0.0" } }));
    await settle();
    assert.equal(installs, 2);
    assert.ok(frames.some((frame) => frame.type === "native.reply" && frame.action === "operation.read" && "result" in frame && frame.result.outcome === "unknown"));
  } finally { f.dispose(); }
});

test("native queue stays bounded across replacement connections and safe snapshots omit engine errors", async () => {
  const f = fixture(), frames: NativeIncomingFrame[] = [];
  let finish!: () => void;
  f.engine.checkForUpdates = () => new Promise<null>((resolve) => { finish = () => resolve(null); });
  const old = f.supervisor.attach(identity, (frame) => frames.push(frame));
  try {
    for (let index = 0; index < 13; index += 1) old.receive(request(identity, `check-${index}`, "update.check"));
    await settle();
    assert.ok(frames.some((frame) => "error_code" in frame && frame.error_code === "host_busy"));
    const current = { ...identity, connection_id: "connection-2", lease_id: "lease-2" };
    const channel = f.supervisor.attach(current, (frame) => frames.push(frame));
    old.close();
    channel.receive(read(current, "check-4"));
    finish();
    await settle();
    assert.ok(frames.some((frame) => frame.type === "native.reply" && frame.action === "operation.read" && "result" in frame && frame.result.outcome === "unknown"));
    f.engine.emit("error", new Error("private path C:/secret/config and raw token"));
    f.engine.emit("download-progress", { percent: 12.375 });
    const report = collectNativeDiagnostics({ isRunning: () => true }, f.updater);
    const safe = JSON.stringify({ snapshot: f.supervisor.snapshot(), report });
    assert.equal(safe.includes("private path"), false);
    assert.equal(safe.includes("raw token"), false);
    assert.ok(report.rows.some((row) => row.code === "backend_running" && row.value === true));
    assert.ok(report.rows.some((row) => row.code === "progress" && row.value === 12));
    assert.equal(f.updater.getState().progress, 12.375, "only the coarse diagnostic value is integer-valued");
  } finally { f.dispose(); }
});
