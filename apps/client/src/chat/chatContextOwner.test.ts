import assert from "node:assert/strict";
import { test } from "node:test";
import { roleHarness } from "../roles/roleTestHarness";
import type { ClientContextState } from "../api/responses.generated";
import { mergeContextStatus } from "./chatContextState";

const status: ClientContextState = { session_key: "role:joye", context_key: "user", model: "model", model_identity: "model:1",
  tokens: 100, source: "actual", model_context_window: 1000, input_limit_tokens: 900,
  can_compact: true, busy: false, reason: "", result: null };

test("context reads survive ready-before-identify and mask overlapping model saves until both owners finish", async () => {
  const h = roleHarness(), owner = h.services.context, cache = owner.cache;
  owner.start();
  h.services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  const release = owner.activate("joye", "role:joye");
  const old = await h.next("chat.context.status");
  await h.services.sessions.identify();
  const current = await h.next("chat.context.status");
  old.ok({ ...status, tokens: 999 });
  current.ok(status);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(cache.get("joye", "role:joye").status?.tokens, 100);
  const first = owner.beginModelUpdate("joye"), second = owner.beginModelUpdate("joye");
  assert.equal(cache.get("joye", "role:joye").status, null);
  first();
  assert.equal(cache.get("joye", "role:joye").status, null);
  assert.equal(h.pending.filter(item=>item.method === "chat.context.status").length, 0);
  second();
  const next = await h.next("chat.context.status"); next.ok({ ...status, model_identity: "model:2", tokens: 200 });
  await new Promise<void>(resolve=>setImmediate(resolve));
  assert.equal(cache.get("joye", "role:joye").status?.tokens, 200);
  release(); owner.dispose(); h.services.sessions.disconnect();
});

test("busy context retains measured numbers only for the same actual model and context", () => {
  const busy = { ...status, tokens: null, source: null, model_context_window: null, input_limit_tokens: null, busy: true };
  assert.equal(mergeContextStatus(status, busy).tokens, 100);
  assert.equal(mergeContextStatus(status, { ...busy, model_identity: "new" }).tokens, null);
  assert.equal(mergeContextStatus(status, { ...busy, context_key: "other" }).tokens, null);
});

test("accepted compaction disconnect is unknown; reconnect reads state and never replays the mutation", async () => {
  const h = roleHarness(), owner = h.services.context;
  owner.start(); await h.services.sessions.identify();
  owner.activate("joye", "role:joye");
  (await h.next("chat.context.status")).ok(status);
  await new Promise<void>(resolve=>setImmediate(resolve));
  const work = owner.compact("joye", "role:joye"), compact = await h.next("chat.context.compact");
  h.services.sessions.disconnect();
  assert.equal(owner.cache.get("joye", "role:joye").action, "unknown");
  compact.reject(new Error("disconnected")); await work;
  h.services.sessions.resetConnection({connectionId:"new",epoch:"new"});
  assert.equal(owner.cache.get("joye", "role:joye").action, "unknown");
  (await h.next("chat.context.status")).ok(status);
  await new Promise<void>(resolve=>setImmediate(resolve));
  assert.equal(owner.cache.get("joye", "role:joye").action, "idle");
  assert.equal(h.pending.some(item=>item.method === "chat.context.compact"), false);
  owner.dispose(); h.services.sessions.disconnect();
});
