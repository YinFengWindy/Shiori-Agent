import assert from "node:assert/strict";
import { test } from "node:test";
import type { BridgeEvent } from "@yinfengwindy/shiori-sdk";
import { nativeAudioPlaybackEvent, type PluginNativeContext, type NativeAudioPlaybackPayload } from "@yinfengwindy/shiori-sdk";
import type {
  DesktopApi,
  DesktopSurfacesApi,
  SurfaceSettledPayload,
  TrayEntryClickedPayload,
} from "../../../src/bridge/shared";
import { unavailableLocalAssetUrl } from "../../../src/assets/localAssetContract";
import type { DesktopInvoke } from "../shared/bridgeInvoke";
import { BackgroundEffectScope } from "./backgroundEffectScope";
import {
  createBackgroundCtx,
  type SurfaceSettledSource,
  type TrayClickSource,
} from "./pluginBackgroundCtx";

function fakeSurfaces(): DesktopSurfacesApi & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    calls,
    create: (...args) => { calls.push(["create", ...args]); return Promise.resolve({ x: 0, y: 0, displayId: "d1" }); },
    destroy: (...args) => { calls.push(["destroy", ...args]); return Promise.resolve(); },
    show: (...args) => { calls.push(["show", ...args]); },
    hide: (...args) => { calls.push(["hide", ...args]); },
    workArea: (...args) => { calls.push(["workArea", ...args]); return Promise.resolve({ x: 0, y: 0, width: 0, height: 0 }); },
    setPosition: (...args) => { calls.push(["setPosition", ...args]); },
    moveTo: (...args) => { calls.push(["moveTo", ...args]); },
    post: (...args) => { calls.push(["post", ...args]); },
    setInteraction: (...args) => { calls.push(["setInteraction", ...args]); },
    setState: (...args) => { calls.push(["setState", ...args]); },
  };
}

/** A fake bridge event source that lets a test push events and inspect subscriber count. */
function fakeEventSource() {
  const listeners = new Set<(event: BridgeEvent) => void>();
  return {
    listenerCount: () => listeners.size,
    onEvent: (listener: (event: BridgeEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (event: BridgeEvent) => { for (const listener of listeners) listener(event); },
  };
}

/** A fake settle source with the same shape as the preload's broadcast. */
function fakeSettledSource() {
  const listeners = new Set<(settled: SurfaceSettledPayload) => void>();
  return {
    listenerCount: () => listeners.size,
    onSurfaceSettled: ((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }) as SurfaceSettledSource,
    emit: (settled: SurfaceSettledPayload) => { for (const listener of listeners) listener(settled); },
  };
}

function fakePluginData(): DesktopApi["pluginData"] & { calls: unknown[][]; stored: Map<string, unknown> } {
  const calls: unknown[][] = [];
  const stored = new Map<string, unknown>();
  return {
    calls,
    stored,
    read: (pluginId) => { calls.push(["read", pluginId]); return Promise.resolve(stored.get(pluginId) ?? null); },
    write: (pluginId, value) => { calls.push(["write", pluginId, value]); stored.set(pluginId, value); return Promise.resolve(); },
  };
}

/** A fake host tray that records calls and lets a test push clicks back. */
function fakeTray() {
  const calls: unknown[][] = [];
  const listeners = new Set<(payload: TrayEntryClickedPayload) => void>();
  return {
    calls,
    listenerCount: () => listeners.size,
    emit: (payload: TrayEntryClickedPayload) => { for (const listener of listeners) listener(payload); },
    api: {
      setEntry: (...args: unknown[]) => { calls.push(["setEntry", ...args]); },
      removeEntry: (...args: unknown[]) => { calls.push(["removeEntry", ...args]); },
      removeAllEntries: (...args: unknown[]) => { calls.push(["removeAllEntries", ...args]); },
      onEntryClicked: () => () => {},
    } as unknown as DesktopApi["tray"],
    onTrayEntryClicked: ((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }) as TrayClickSource,
  };
}

const failingInvoke = (() => Promise.reject(new Error("unused"))) as DesktopInvoke;

test("playback host events are token scoped, reject shared bridge spoofing and stop on disposal", async () => {
  const source = fakeEventSource();
  const listeners = new Set<Parameters<DesktopApi["native"]["onPlayback"]>[0]>();
  const identities: PluginNativeContext[] = [];
  const native: DesktopApi["native"] = {
    open: async (identity) => { identities.push(identity); return identity.owner; },
    call: async <T,>() => undefined as T,
    onKey: () => () => {},
    onPlayback: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  const invoke: DesktopInvoke = async (request) => ({ id: "open", type: "response", method: request.method, payload: { generation: "g1" }, error: null });
  const scope = new BackgroundEffectScope();
  const first = makeCtx({ scope, invoke, native, onEvent: source.onEvent });
  const otherScope = new BackgroundEffectScope();
  const other = makeCtx({ pluginId: "other", scope: otherScope, invoke, native, onEvent: source.onEvent });
  const received: unknown[][] = [[], []];
  first.hostEvents.on(nativeAudioPlaybackEvent, (value) => received[0]!.push(value));
  other.hostEvents.on(nativeAudioPlaybackEvent, (value) => received[1]!.push(value));
  await first.native.audio.play({ audio_base64: "AQ==", format: "wav" });
  await other.native.audio.play({ audio_base64: "AQ==", format: "wav" });
  const identity = identities[0]!;
  const payload: NativeAudioPlaybackPayload = { ...identity, playback_id: "1", request_id: "clip", phase: "level", amplitude: .5 };
  source.emit({ id: "spoof", type: "event", method: nativeAudioPlaybackEvent, payload });
  for (const listener of listeners) {
    listener({ token: identity.owner, payload: { ...payload, generation: "old" } });
    listener({ token: identity.owner, payload });
  }
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(received, [[payload], []]);
  await scope.disposeAll();
  for (const listener of listeners) listener({ token: identity.owner, payload });
  await Promise.resolve(); assert.deepEqual(received, [[payload], []]);
  await otherScope.disposeAll(); assert.equal(listeners.size, 0);
});

function makeCtx(overrides: Partial<Parameters<typeof createBackgroundCtx>[0]> = {}) {
  const scope = overrides.scope ?? new BackgroundEffectScope();
  return createBackgroundCtx({
    pluginId: "demo",
    surfaces: fakeSurfaces(),
    invoke: failingInvoke,
    onEvent: () => () => {},
    onSurfaceSettled: () => () => {},
    onSurfaceMessage: () => () => {},
    native: { open: async () => "native", call: async <T,>() => undefined as T, onKey: () => () => {}, onPlayback: () => () => {} },
    pluginData: fakePluginData(),
    tray: fakeTray().api,
    onTrayEntryClicked: () => () => {},
    localAssetUrl: () => unavailableLocalAssetUrl,
    reportFailure: () => {},
    ...overrides,
    scope,
  });
}

test("legacy SDK chat cancels the exact role turn during teardown through the canonical API", async () => {
  const turns = new Map<string, string>();
  const invoke: DesktopInvoke = async ({ method, payload }) => {
    const roleId = String(payload.role_id);
    const turnId = String(payload.turn_id);
    if (method === "chat.send") {
      turns.set(roleId, turnId);
      return { id: "send", type: "response", method, payload: {
        session: { key: `role:${roleId}`, metadata: { role_id: roleId }, created_at: "", updated_at: "", last_consolidated: 0, revision: 1 },
        message: { id: "original-user", role: "user", content: "hello" }, turn_id: turnId, events: [],
      }, error: null };
    }
    assert.equal(method, "chat.cancel");
    assert.deepEqual(Object.keys(payload).sort(), ["role_id", "turn_id"]);
    assert.equal(turns.get(roleId), turnId, "cancellation must target the originally accepted role and turn");
    turns.delete(roleId);
    return { id: "cancel", type: "response", method, payload: {
      status: "interrupted", session_key: `role:${roleId}`, turn_id: turnId, message: "已中止",
    }, error: null };
  };
  const scope = new BackgroundEffectScope();
  const ctx = makeCtx({ invoke, scope });
  // The published SDK does not require operation/client-message IDs. A role may itself contain a prefix.
  await ctx.chat.send({ role_id: "role:joye", turn_id: "turn-1", content: "hello", media: [] });
  await assert.rejects(ctx.chat.cancel({ session_key: "channel:joye", turn_id: "turn-1" }), /只能取消角色会话/);
  assert.equal(turns.size, 1);
  ctx.effect("cancel running chat", async () => {
    await ctx.chat.cancel({ session_key: "role:role:joye", turn_id: "turn-1" });
  });
  assert.deepEqual(await scope.disposeAll(), []);
  assert.equal(turns.size, 0);
  assert.throws(() => ctx.chat.send({ role_id: "role:joye", turn_id: "turn-2", content: "late", media: [] }), /已处置/);
});

test("ctx.surfaces binds the plugin id ahead of every call", async () => {
  const surfaces = fakeSurfaces();
  const ctx = makeCtx({ surfaces });

  await ctx.surfaces.create("main", { body: { width: 1, height: 1 } }, { x: 0, y: 0 });
  ctx.surfaces.show("main");
  ctx.surfaces.setPosition("main", { x: 1, y: 2 });

  assert.deepEqual(surfaces.calls, [
    ["create", "demo", "main", { body: { width: 1, height: 1 } }, { x: 0, y: 0 }],
    ["show", "demo", "main"],
    ["setPosition", "demo", "main", { x: 1, y: 2 }],
  ]);
});

test("ctx.rpc scopes calls to <pluginId>.* and returns the unwrapped payload", async () => {
  const requests: unknown[] = [];
  let owner: unknown;
  const invoke: DesktopInvoke = (request) => {
    if (request.method === "plugins.communication.open") {
      owner = request.payload.owner;
      return Promise.resolve({ id: "open", type: "response", method: request.method, payload: { generation: "g1" }, error: null });
    }
    requests.push(request);
    return Promise.resolve({ id: "x", type: "response", method: request.method, payload: { ok: true }, error: null });
  };
  const ctx = makeCtx({ invoke });

  const result = await ctx.rpc.call<{ ok: boolean }>("doThing", { a: 1 });

  assert.deepEqual(requests, [{ method: "demo.doThing", payload: { a: 1, __plugin_context: { plugin_id: "demo", generation: "g1", owner } } }]);
  assert.deepEqual(result, { ok: true });
});

test("ctx.hostEvents filters by method and excludes plugin-owned envelopes", () => {
  const source = fakeEventSource();
  const ctx = makeCtx({ onEvent: source.onEvent });

  const received: unknown[] = [];
  ctx.hostEvents.on("session.updated", (payload) => received.push(payload));

  source.emit({ id: "1", type: "event", method: "session.updated", payload: { n: 1 } });
  source.emit({ id: "2", type: "event", method: "unrelated.event", payload: { n: 2 } });
  source.emit({ id: "3", type: "event", method: "session.updated", payload: { n: 3 }, pluginGeneration: "g1" });

  assert.deepEqual(received, [{ n: 1 }]);
});

test("ctx.events preserves the complete producer envelope for proactive consumers", async () => {
  const source = fakeEventSource();
  const scope = new BackgroundEffectScope();
  const ctx = makeCtx({ onEvent: source.onEvent, scope });
  const received: BridgeEvent[] = [];
  ctx.hostEvents.on("session.updated", (_payload, event) => received.push(event));
  const event: BridgeEvent = { id: "proactive", type: "event", method: "session.updated", payload: { role_id: "mira" } };
  source.emit(event);
  assert.deepEqual(received, [event]);
  await scope.disposeAll();
  source.emit(event);
  assert.equal(received.length, 1);
  assert.equal(source.listenerCount(), 0);
});

test("ctx.events.on registers its unsubscribe as an event-phase effect, released on disposeAll", async () => {
  const source = fakeEventSource();
  const scope = new BackgroundEffectScope();
  const ctx = makeCtx({ onEvent: source.onEvent, scope });

  ctx.hostEvents.on("session.updated", () => {});
  assert.equal(source.listenerCount(), 1);

  await scope.disposeAll();
  assert.equal(source.listenerCount(), 0, "subscription must be released on teardown");
});

test("ctx.effect's terminate always runs after ctx.events.on's unsubscribe, in #227's exact registration order", async () => {
  const order: string[] = [];
  // Wraps the fake source so unsubscribing is independently observable in
  // `order`, not just inferable from listener count.
  const source = fakeEventSource();
  const observedOnEvent = (listener: Parameters<typeof source.onEvent>[0]) => {
    const unsubscribe = source.onEvent(listener);
    return () => { order.push("unsubscribe"); unsubscribe(); };
  };
  const scope = new BackgroundEffectScope();
  const ctx = makeCtx({ onEvent: observedOnEvent, scope });

  // Natural, "readable" authoring order that broke the backend twice (#227):
  // subscribe first, register the terminate-style effect after.
  ctx.hostEvents.on("session.updated", () => {});
  ctx.effect("controller_terminate", () => { order.push("terminate"); });

  await scope.disposeAll();
  assert.deepEqual(order, ["unsubscribe", "terminate"]);
  assert.equal(source.listenerCount(), 0);
});

const settled = (overrides: Partial<SurfaceSettledPayload> = {}): SurfaceSettledPayload => ({
  pluginId: "demo",
  surfaceId: "main",
  placement: {
    anchor: { x: 3, y: 4 },
    bodyOffset: { x: 0, y: 0 },
    workArea: { x: 0, y: 0, width: 100, height: 100 },
  },
  reason: "drag",
  displayId: "d1",
  ...overrides,
});

test("ctx.surfaces.onSettled sees its own surface and nothing else", () => {
  const source = fakeSettledSource();
  const ctx = makeCtx({ onSurfaceSettled: source.onSurfaceSettled });

  const received: unknown[] = [];
  ctx.surfaces.onSettled("main", (value) => received.push(value));

  source.emit(settled());
  // Another surface of the same plugin, and another plugin's surface with the
  // same surface id: neither is this subscription's business.
  source.emit(settled({ surfaceId: "other" }));
  source.emit(settled({ pluginId: "rival" }));

  assert.deepEqual(received, [{
    placement: settled().placement,
    reason: "drag",
    displayId: "d1",
  }]);
});

test("ctx.surfaces.onSettled releases its subscription in the event phase, before ctx.effect", async () => {
  const order: string[] = [];
  const source = fakeSettledSource();
  const observed: SurfaceSettledSource = (listener) => {
    const unsubscribe = source.onSurfaceSettled(listener);
    return () => { order.push("unsubscribe"); unsubscribe(); };
  };
  const scope = new BackgroundEffectScope();
  const ctx = makeCtx({ onSurfaceSettled: observed, scope });

  ctx.surfaces.onSettled("main", () => {});
  ctx.effect("controller_terminate", () => { order.push("terminate"); });
  assert.equal(source.listenerCount(), 1);

  await scope.disposeAll();
  assert.deepEqual(order, ["unsubscribe", "terminate"]);
  assert.equal(source.listenerCount(), 0);
});

test("ctx.store binds the plugin id, so a plugin cannot read another's data by mistake", async () => {
  const pluginData = fakePluginData();
  const ctx = makeCtx({ pluginData });

  assert.equal(await ctx.store.read(), null);
  await ctx.store.write({ visible: true });

  assert.deepEqual(pluginData.calls, [
    ["read", "demo"],
    ["write", "demo", { visible: true }],
  ]);
  assert.deepEqual(pluginData.stored.get("demo"), { visible: true });
});

test("ctx.assets.url answers null for a path the host never granted", () => {
  const granted = new Map([["C:/roles/mira/sheet.webp", "shiori-asset://local/token-1"]]);
  const ctx = makeCtx({
    localAssetUrl: (path) => granted.get(path) ?? unavailableLocalAssetUrl,
  });

  assert.equal(ctx.assets.url("C:/roles/mira/sheet.webp"), "shiori-asset://local/token-1");
  // The placeholder URL means "no grant", and a plugin deciding whether it can
  // show a package must not mistake it for one.
  assert.equal(ctx.assets.url("C:/roles/mira/missing.webp"), null);
  assert.equal(ctx.assets.url(""), null);
});

test("ctx.reportFailure hands the failure to the host's diagnostic sink, naming the plugin", () => {
  const reported: [string, unknown][] = [];
  const ctx = makeCtx({ reportFailure: (what, error) => { reported.push([what, error]); } });
  const failure = new Error("bridge 还没起来");

  ctx.reportFailure("restore", failure);

  // The plugin passes only its operation; the host adds whose it was, so a
  // plugin cannot log under another plugin's name or forget its own.
  assert.deepEqual(reported, [["demo restore", failure]]);
});

test("ctx.tray binds the plugin id and routes clicks to the right handler", () => {
  const tray = fakeTray();
  const ctx = makeCtx({ tray: tray.api, onTrayEntryClicked: tray.onTrayEntryClicked });

  const clicked: string[] = [];
  ctx.tray.setEntry("toggle", { label: "显示桌宠", onClick: () => clicked.push("toggle") });
  ctx.tray.setEntry("settings", { label: "桌宠设置", enabled: false, onClick: () => clicked.push("settings") });

  assert.deepEqual(tray.calls, [
    ["setEntry", "demo", "toggle", { label: "显示桌宠", enabled: undefined }],
    ["setEntry", "demo", "settings", { label: "桌宠设置", enabled: false }],
  ]);

  tray.emit({ pluginId: "demo", entryId: "settings" });
  // Another plugin's click on an id this plugin also uses must not run this
  // plugin's handler.
  tray.emit({ pluginId: "rival", entryId: "toggle" });
  tray.emit({ pluginId: "demo", entryId: "toggle" });

  assert.deepEqual(clicked, ["settings", "toggle"]);
});

test("rewriting an entry replaces its handler rather than stacking another", () => {
  const tray = fakeTray();
  const ctx = makeCtx({ tray: tray.api, onTrayEntryClicked: tray.onTrayEntryClicked });

  const clicked: string[] = [];
  ctx.tray.setEntry("toggle", { label: "显示桌宠", onClick: () => clicked.push("show") });
  ctx.tray.setEntry("toggle", { label: "隐藏桌宠", onClick: () => clicked.push("hide") });

  tray.emit({ pluginId: "demo", entryId: "toggle" });

  // The pet rewrites this item on every show/hide; an accumulating handler
  // list would make one click do both.
  assert.deepEqual(clicked, ["hide"]);
  assert.equal(tray.listenerCount(), 1, "one click subscription, however many setEntry calls");
});

test("ctx.tray subscribes to clicks only once, and only when the plugin uses it", () => {
  const tray = fakeTray();
  const ctx = makeCtx({ tray: tray.api, onTrayEntryClicked: tray.onTrayEntryClicked });

  assert.equal(tray.listenerCount(), 0, "a plugin with no tray item must not subscribe");

  ctx.tray.setEntry("toggle", { label: "显示桌宠", onClick: () => {} });
  ctx.tray.setEntry("settings", { label: "桌宠设置", onClick: () => {} });

  assert.equal(tray.listenerCount(), 1);
});

test("teardown cuts tray clicks before reclaiming the entries, and reclaims them host-side", async () => {
  // One ordered log for both steps. Recording them in separate arrays would
  // assert that each happened but never that the unsubscribe came first —
  // which is the whole point, and is exactly what a single-phase scope would
  // get wrong (LIFO would reclaim the entries first).
  const order: string[] = [];
  const tray = fakeTray();
  const observed: TrayClickSource = (listener) => {
    const unsubscribe = tray.onTrayEntryClicked(listener);
    return () => { order.push("unsubscribe"); unsubscribe(); };
  };
  const scope = new BackgroundEffectScope();
  const ctx = makeCtx({
    tray: {
      ...tray.api,
      removeAllEntries: (pluginId: string) => {
        order.push(`removeAllEntries:${pluginId}`);
        tray.api.removeAllEntries(pluginId);
      },
    },
    onTrayEntryClicked: observed,
    scope,
  });
  ctx.tray.setEntry("toggle", { label: "显示桌宠", onClick: () => order.push("clicked") });
  tray.calls.length = 0;

  await scope.disposeAll();

  // #227's phase rule applied to the tray: a click landing mid-teardown must
  // not reach a plugin that is being disposed, so the subscription is cut
  // before the entries it drives are reclaimed.
  assert.deepEqual(order, ["unsubscribe", "removeAllEntries:demo"]);
  assert.equal(tray.listenerCount(), 0);
  // One host-side call, not a replay of removeEntry per id: the host owns the
  // menu, so this reclaims everything even if this side's bookkeeping drifted.
  assert.deepEqual(tray.calls, [["removeAllEntries", "demo"]]);
});

test("removeEntry drops the handler, so a stale click does nothing", () => {
  const tray = fakeTray();
  const ctx = makeCtx({ tray: tray.api, onTrayEntryClicked: tray.onTrayEntryClicked });
  const clicked: string[] = [];
  ctx.tray.setEntry("toggle", { label: "显示桌宠", onClick: () => clicked.push("toggle") });

  ctx.tray.removeEntry("toggle");
  tray.emit({ pluginId: "demo", entryId: "toggle" });

  assert.deepEqual(clicked, []);
  assert.deepEqual(tray.calls.at(-1), ["removeEntry", "demo", "toggle"]);
});

test("a setEntry that lands after teardown does not put the item back", async () => {
  const tray = fakeTray();
  const scope = new BackgroundEffectScope();
  const ctx = makeCtx({ tray: tray.api, onTrayEntryClicked: tray.onTrayEntryClicked, scope });
  ctx.tray.setEntry("toggle", { label: "显示桌宠", onClick: () => {} });

  await scope.disposeAll();
  tray.calls.length = 0;

  // A plugin can have an await in flight across being disabled — the pet
  // persists its position outside its own operation queue, so a store write
  // can return after teardown and drive one more refresh. Writing the entry
  // back would leave a menu item whose click subscription is already cut:
  // it outlives its plugin and does nothing when clicked, until the next
  // launch.
  ctx.tray.setEntry("toggle", { label: "隐藏桌宠", onClick: () => {} });
  ctx.tray.removeEntry("toggle");

  assert.deepEqual(tray.calls, []);
});

test("late event registrations cannot leak after scope disposal", async () => {
  const source = fakeEventSource();
  const settled = fakeSettledSource();
  const scope = new BackgroundEffectScope();
  const ctx = makeCtx({ onEvent: source.onEvent, onSurfaceSettled: settled.onSurfaceSettled, scope });
  await scope.disposeAll();
  assert.throws(() => ctx.hostEvents.on("chat.done", () => {}), /已处置/);
  assert.throws(() => ctx.surfaces.onSettled("main", () => {}), /已处置/);
  await assert.rejects(ctx.events.on("changed", () => {}), { code: "plugin_unavailable" });
  assert.equal(source.listenerCount(), 0);
  assert.equal(settled.listenerCount(), 0);
});
