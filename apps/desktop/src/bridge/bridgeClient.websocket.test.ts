import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { BridgeEvent } from "@yinfengwindy/shiori-sdk/contract";
import { DesktopBridgeClient } from "./bridgeClient.js";
import { parseBridgeEndpoint } from "./bridgeWebSocket.js";
import { CLIENT_API_VERSION } from "./clientProtocol.generated.js";
import { DesktopUpdateController } from "../updateController.js";
import { NativeHostSupervisor } from "./nativeHostSupervisor.js";

// A real child process and loopback WebSocket peer exercise the private stdout
// bootstrap, masked client frames, authenticated RPCs and owner stdin lifetime.
// This small fixture only implements the text/close frames used by these tests.
const probe = String.raw`
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
const token = 'private-process-secret-do-not-forward';
const sockets = new Set();
const requests = [];
const nativeMode = false;
const nativeFrames = [];
const nativeCapability = 'separate-native-capability';
let connections = 0;
let authenticated = 0;
function send(socket, frame) {
  const payload = Buffer.from(JSON.stringify(frame));
  const header = Buffer.alloc(payload.length < 126 ? 2 : 4);
  header[0] = 0x81;
  header[1] = payload.length < 126 ? payload.length : 126;
  if (payload.length >= 126) header.writeUInt16BE(payload.length, 2);
  socket.write(Buffer.concat([header, payload]));
}
const server = createServer((_request, response) => response.writeHead(404).end());
server.on('upgrade', (request, socket) => {
  if (request.url !== '/bridge' || request.headers.origin) {
    socket.destroy(); return;
  }
  const key = createHash('sha1')
    .update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + key + '\r\n\r\n');
  sockets.add(socket);
  socket.on('close', () => sockets.delete(socket));
  socket.on('error', () => socket.destroy());
  connections++;
  let ready = false;
  let buffer = Buffer.alloc(0);
  socket.on('data', chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 2) {
      let size = buffer[1] & 127;
      let offset = 2;
      if (size === 126) {
        if (buffer.length < 4) return;
        size = buffer.readUInt16BE(2); offset = 4;
      }
      if (size === 127 || !(buffer[1] & 128)) { socket.destroy(); return; }
      if (buffer.length < offset + 4 + size) return;
      const opcode = buffer[0] & 15;
      const mask = buffer.subarray(offset, offset + 4);
      const body = Buffer.from(buffer.subarray(offset + 4, offset + 4 + size));
      buffer = buffer.subarray(offset + 4 + size);
      if (opcode === 8) { socket.end(Buffer.from([0x88, 0])); return; }
      if (opcode !== 1) { socket.destroy(); return; }
      for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
      const frame = JSON.parse(body.toString('utf8'));
      if (!ready) {
        if (frame.type !== 'auth' || frame.token !== token) { socket.destroy(); return; }
        if (nativeMode && (frame.native?.capability !== nativeCapability || frame.native?.host_epoch !== 'main-epoch')) { socket.destroy(); return; }
        ready = true; authenticated++;
        send(socket, {type: 'ready', protocol: 1, client_api_version: ${CLIENT_API_VERSION}, connection_id: 'connection-' + connections, epoch: 'test-epoch',
          ...(nativeMode ? {native: {protocol:1, host_ref:'stable-host', host_epoch:'main-epoch', lease_id:'lease-' + connections, registration_seq:frame.native.registration_seq}} : {})});
        continue;
      }
      if (frame.type === 'native.reply' || frame.type === 'native.state') { nativeFrames.push(frame); continue; }
      requests.push(frame.method);
      if (frame.method === 'native-probe') send(socket, {type:'native.request', protocol:1, backend_epoch:'test-epoch',
        connection_id:'connection-' + connections, lease_id:'lease-' + connections, host_ref:'stable-host',host_epoch:'main-epoch',
        request_id:'native-status', action:'host.status', params:{}});
      if (frame.method === 'disconnect') { socket.destroy(); return; }
      if (frame.method === 'block') continue;
      if (frame.method === 'exit') process.exit(7);
      if (frame.method === 'event') {
        send(socket, {type: 'event', id: 'changed', method: 'session.updated', payload: {text: '电脑事件'}});
      }
      const payload = frame.method === 'stats' ? {requests, connections, authenticated, nativeFrames}
        : frame.method === 'health' ? {ok: true} : frame.payload;
      send(socket, {type: 'response', id: frame.id, method: frame.method, payload, error: null});
    }
  });
});
server.listen(0, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({type: 'event', id: 'bridge-listening', method: 'bridge.listening', payload: {
    url: 'ws://127.0.0.1:' + server.address().port + '/bridge', token, protocol: 1,
    ...(nativeMode ? {native:{protocol:1, capability:nativeCapability, expected_host_epoch:'main-epoch'}} : {}),
  }}) + '\n');
});
process.stdin.resume();
process.stdin.on('end', () => {
  for (const socket of sockets) socket.destroy();
  server.close(() => process.exit(0));
});
`;

async function withClient(run: (client: DesktopBridgeClient, events: BridgeEvent[]) => Promise<void>, script = probe, nativeHost?: NativeHostSupervisor) {
  const directory = mkdtempSync(join(tmpdir(), "shiori-websocket-"));
  const path = join(directory, "probe.mjs");
  writeFileSync(path, script, "utf8");
  const client = new DesktopBridgeClient({
    executable: process.execPath,
    args: [path, "bridge", "--transport", "websocket"],
    cwd: directory,
  });
  const events: BridgeEvent[] = [];
  if (nativeHost) client.setNativeHost(nativeHost);
  client.on("event", (event: BridgeEvent) => events.push(event));
  try {
    await client.start();
    await run(client, events);
  } finally {
    await client.stop();
    // The fixture path is freshly created by this test, never user-provided.
    rmSync(directory, { recursive: true, force: true });
  }
}

test("authenticates a real loopback peer and never exposes bootstrap credentials", { timeout: 10_000 }, async () => {
  await withClient(async (client, events) => {
    const response = await client.invoke({ method: "echo", payload: { text: "你好，栞" } });
    assert.equal(response.error, null);
    assert.deepEqual(response.payload, { text: "你好，栞" });
    await client.invoke({ method: "event", payload: {} });
    const stats = await client.invoke({ method: "stats", payload: {} });
    assert.equal(stats.payload?.authenticated, 1);
    assert.equal(events[0]?.method, "bridge.ready");
    assert.deepEqual(events[0]?.payload, { connection_id: "connection-1", epoch: "test-epoch", client_api_version: CLIENT_API_VERSION });
    assert.deepEqual(client.getConnectionIdentity(), events[0]?.payload);
    assert.equal(events.at(-1)?.method, "session.updated");
    assert.equal(JSON.stringify(events).includes("private-process-secret"), false);
    assert.equal(events.some(event => event.method === "bridge.listening"), false);
    await client.stop();
    assert.equal(client.isRunning(), false);
    assert.equal(client.getLastError(), "bridge stopped");
  });
});

test("socket loss leaves its child running, reports unknown outcome and never replays requests", { timeout: 10_000 }, async () => {
  await withClient(async (client, events) => {
    const reconnected = new Promise<void>(resolve => {
      const listener = (event: BridgeEvent) => {
        if (event.method === "bridge.ready") {
          client.off("event", listener);
          resolve();
        }
      };
      client.on("event", listener);
    });
    const lost = await client.invoke({ method: "disconnect", payload: {} });
    assert.equal(lost.error?.code, "bridge_exit");
    assert.equal(lost.error?.details?.outcome, "unknown");
    assert.equal(client.isRunning(), true);
    await reconnected;
    const stats = await client.invoke({ method: "stats", payload: {} });
    assert.equal(stats.payload?.connections, 2);
    assert.equal(stats.payload?.authenticated, 2);
    assert.deepEqual(stats.payload?.requests, ["health", "disconnect", "stats"]);
    assert.equal(events.filter(event => event.method === "bridge.ready").length, 2);
    assert.equal(client.getConnectionIdentity()?.connection_id, "connection-2");
  });
});

test("rejects an incompatible client API before sending any business RPC", { timeout: 10_000 }, async () => {
  await assert.rejects(withClient(async () => assert.fail("incompatible backend must not start"),
    probe.replace(`client_api_version: ${CLIENT_API_VERSION}`, "client_api_version: 999")), /Unsupported client API handshake/);
});

test("a backend process exit settles all waiting socket requests", { timeout: 10_000 }, async () => {
  await withClient(async client => {
    const blocked = client.invoke({ method: "block", payload: {} });
    const exiting = client.invoke({ method: "exit", payload: {} });
    const responses = await Promise.all([blocked, exiting]);
    assert.equal(responses.every(response => response.error?.code === "bridge_exit"), true);
    // A close frame can precede the OS exit notification; stop joins that exit.
    await client.stop();
    assert.equal(client.isRunning(), false);
  });
});

test("bootstrap validation rejects non-loopback and credential-bearing endpoints", () => {
  for (const url of ["ws://example.com:8000/bridge", "ws://127.0.0.1:8000/bridge?token=secret", "ws://user:secret@127.0.0.1:8000/bridge"]) {
    assert.throws(() => parseBridgeEndpoint({ type: "event", method: "bridge.listening", payload: { url, token: "secret", protocol: 1 } }), /private loopback/);
  }
});

test("native bootstrap and fixed control frames stay outside ordinary event and RPC delivery", { timeout: 10_000 }, async () => {
  const updater = new DesktopUpdateController({ version: "1.0.0", engine: null, publish: () => undefined, onError: () => undefined });
  const host = new NativeHostSupervisor({ hostEpoch: "main-epoch", updater,
    restartBackend: async () => assert.fail("status cannot restart"), relaunchApplication: () => assert.fail("status cannot relaunch"),
    collectDiagnostics: () => ({ rows: [], truncated: false }),
  });
  try {
    await withClient(async (client, events) => {
      await client.invoke({ method: "native-probe", payload: {} });
      const stats = await client.invoke({ method: "stats", payload: {} });
      const frames = stats.payload?.nativeFrames;
      assert.ok(Array.isArray(frames));
      assert.ok(frames.some((frame) => frame.type === "native.reply" && frame.action === "host.status" && frame.result.phase === "unsupported"));
      assert.ok(frames.some((frame) => frame.type === "native.state"));
      assert.equal(JSON.stringify(events).includes("native"), false);
      assert.equal(JSON.stringify(client.getConnectionIdentity()).includes("lease"), false);
      assert.equal(JSON.stringify(events).includes("capability"), false);
      const echoed = await client.invoke({ method: "echo", payload: { type: "native.request", action: "application.relaunch" } });
      assert.deepEqual(echoed.payload, { type: "native.request", action: "application.relaunch" });
    }, probe.replace("const nativeMode = false;", "const nativeMode = true;"), host);
  } finally { host.dispose(); updater.dispose(); }
});
