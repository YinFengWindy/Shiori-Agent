import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIENT_API_VERSION } from "../api/requests.generated";
import { ClientApiError, createClientApi } from "../api/clientApi";
import { WebConnection } from "./connection";

test("long settings apply and context compaction keep waiting while reads expire and disconnect stays unknown", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const sent: Array<{ id: string; method: string }> = [];
  class Socket {
    static OPEN = 1;
    static instances: Socket[] = [];
    readyState = 1;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      Socket.instances.push(this);
      queueMicrotask(() => this.emit({ type: "ready", protocol: 1, client_api_version: CLIENT_API_VERSION,
        instance_id: "instance", device: { id: "device" }, connection_id: "connection", epoch: "epoch" }));
    }
    emit(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
    send(text: string) {
      const request = JSON.parse(text);
      if (request.type === "ping") { this.emit({ type: "pong" }); return; }
      sent.push(request);
    }
    close() { this.readyState = 3; this.onclose?.(); }
  }
  const previousSocket = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  const previousLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "WebSocket", { configurable: true, value: Socket });
  Object.defineProperty(globalThis, "location", { configurable: true, value: { href: "https://shiori.example/" } });
  const connection = new WebConnection(() => {});
  try {
    await connection.connect();
    const socket = Socket.instances[0];
    const api = createClientApi((method, payload) => connection.request(method, payload));
    let settled = false;
    const applying = api.request("settings.apply", { operation_id: "save", expected_epoch: "epoch", expected_generation: 1,
      patch: { advanced: { max_iterations: 8 } } }).then(value => { settled = true; return value; });
    let compactSettled = false;
    const compacting = connection.request("chat.context.compact", { role_id: "role" }).then(value => { compactSettled = true; return value; });
    const reading = api.request("settings.read", {}).catch(error => error);
    t.mock.timers.tick(31_000);
    const readError: unknown = await reading;
    assert.ok(readError instanceof ClientApiError);
    assert.equal(readError.outcome, "unknown");
    assert.equal(settled, false);
    assert.equal(compactSettled, false, "accepted compaction must survive the ordinary 30 second read deadline");
    socket.emit({ type: "response", id: sent[1].id, method: "chat.context.compact", payload: {}, error: null });
    await compacting;
    socket.emit({ type: "response", id: sent[0].id, method: "settings.apply", payload: { epoch: "epoch", generation: 2, changed: true }, error: null });
    assert.deepEqual(await applying, { epoch: "epoch", generation: 2, changed: true });
    const interrupted = api.request("settings.apply", { operation_id: "second", expected_epoch: "epoch", expected_generation: 2, patch: {} }).catch(error => error);
    const interruptedCompact = connection.request("chat.context.compact", { role_id: "role" }).catch(error => error);
    connection.close();
    const compactFailure: unknown = await interruptedCompact;
    assert.ok(compactFailure instanceof ClientApiError);
    assert.equal(compactFailure.outcome, "unknown");
    const failure: unknown = await interrupted;
    assert.ok(failure instanceof ClientApiError);
    assert.equal(failure.outcome, "unknown");
    assert.deepEqual(sent.map(item => item.method), ["settings.apply", "chat.context.compact", "settings.read", "settings.apply", "chat.context.compact"], "transport never resends the accepted operation");
  } finally {
    connection.close();
    if (previousSocket) Object.defineProperty(globalThis, "WebSocket", previousSocket); else Reflect.deleteProperty(globalThis, "WebSocket");
    if (previousLocation) Object.defineProperty(globalThis, "location", previousLocation); else Reflect.deleteProperty(globalThis, "location");
  }
});
