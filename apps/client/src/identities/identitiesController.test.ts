import assert from "node:assert/strict";
import { test } from "node:test";
import { roleHarness } from "../roles/roleTestHarness";
import { createIdentitiesController } from "./identitiesController";
test("safe pairing replacement/consumption events overtake delayed secret replies; disconnect and close clear secrets", async () => {
  const { services, next } = roleHarness();
  services.sessions.resetConnection({ connectionId: "c", epoch: "e" });
  const owner = createIdentitiesController(services);
  let watermark = 0;
  const expires_at = new Date(Date.now() + 600000).toISOString();
  function event(pairing_id: string, status: "created" | "consumed") {
    assert.equal(services.sessions.receive({ type: "event", method: "identities.pairing.updated", payload: { pairing_id, status, expires_at }, connection_id: "c", epoch: "e", watermark: ++watermark }), true);
  }
  const creating = owner.createCode(), first = await next("identities.pairing.create");
  event("old", "created"); event("new", "created");
  first.ok({ pairing_id: "old", code: "SECRET", expires_at });
  await creating;
  assert.equal(owner.getSnapshot().code, null);
  const secondWork = owner.createCode(), second = await next("identities.pairing.create");
  event("valid", "created");
  second.ok({ pairing_id: "valid", code: "VISIBLE", expires_at });
  await secondWork;
  assert.equal(owner.getSnapshot().code?.code, "VISIBLE");
  event("valid", "consumed");
  assert.equal(owner.getSnapshot().code, null);
  const lastWork = owner.createCode(), last = await next("identities.pairing.create");
  services.sessions.disconnect();
  last.ok({ pairing_id: "late", code: "LATE", expires_at });
  await lastWork;
  assert.equal(owner.getSnapshot().code, null);
  owner.dispose();
});

test("a missed pairing event clears the displayed secret and fences a pending secret without retiring unbind", async () => {
  const { services, next, pending } = roleHarness();
  await services.sessions.identify();
  services.sessions.resetConnection({ connectionId: "c", epoch: "e" });
  const owner = createIdentitiesController(services);
  const identity = { id: "binding", plugin_id: "qq", user_id: "42", scope: "platform" as const, account_id: "", bound_at: "one", avatar_abs: null, avatar_resource: null };
  const expires_at = new Date(Date.now() + 600000).toISOString();
  try {
    const creating = owner.createCode();
    (await next("identities.pairing.create")).ok({ pairing_id: "old", code: "OLD", expires_at }); await creating;
    services.sessions.receive({ method: "accounts.updated", connection_id: "c", epoch: "e", watermark: 2, payload: { account_id: "a" } });
    assert.equal(owner.getSnapshot().code, null);
    const delayed = owner.createCode(), secret = await next("identities.pairing.create");
    owner.requestUnbind(identity);
    const unbinding = owner.confirmUnbind(), unbind = await next("identities.unbind");
    const syncing = services.sessions.sync("joye");
    (await next("session.sync")).ok({
      session: { key: "role:joye", created_at: "", updated_at: "", last_consolidated: 0, metadata: { role_id: "joye" }, revision: 1 },
      page: { messages: [], limit: 50, has_more: false, oldest_seq: null, newest_seq: null, session_oldest_seq: null,
        session_newest_seq: null, total_count: 0, before_seq: null, next_before_seq: null, revision: 1 },
      revision: 1, epoch: "e", active_turn: null, connection_id: "c", watermark: 4, observed_watermark: 4,
    });
    await syncing;
    assert.equal(owner.getSnapshot().unbinding, true);
    secret.ok({ pairing_id: "late", code: "LATE", expires_at }); await delayed;
    assert.equal(owner.getSnapshot().code, null);
    unbind.ok({ identity_id: identity.id });
    for (let attempt = 0; attempt < 5; attempt++) {
      await new Promise<void>(resolve => setImmediate(resolve));
      while (pending.some(item => item.method === "identities.list")) (await next("identities.list")).ok({ identities: [] });
    }
    await unbinding;
    assert.equal(owner.getSnapshot().pendingUnbind, null);
    assert.equal(owner.getSnapshot().unbinding, false);
  } finally { owner.dispose(); services.sessions.disconnect(); }
});
test("identity and account label refresh keep code, rebind clears it and expired response is never shown", async () => {
  const { services, next } = roleHarness();
  services.sessions.resetConnection({ connectionId: "c", epoch: "e" });
  const owner = createIdentitiesController(services);
  const identity = { id: "binding", plugin_id: "qq", user_id: "42", scope: "platform", account_id: "", bound_at: "one", avatar_abs: null, avatar_resource: null };
  const load = owner.refresh(); (await next("identities.list")).ok({ identities: [identity] }); await load;
  const create = owner.createCode(); (await next("identities.pairing.create")).ok({ pairing_id: "p", code: "CODE", expires_at: new Date(Date.now() + 600000).toISOString() }); await create;
  const knownChat = owner.refresh(); (await next("identities.list")).ok({ identities: [identity] }); await knownChat;
  assert.equal(owner.getSnapshot().code?.code, "CODE");
  services.sessions.receive({ method: "accounts.updated", payload: { account_id: "account" }, connection_id: "c", epoch: "e", watermark: 1 });
  (await next("identities.list")).ok({ identities: [{ ...identity, account_label: "Current account name" }] });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(owner.getSnapshot().identities?.[0].account_label, "Current account name");
  assert.equal(owner.getSnapshot().code?.code, "CODE");
  const rebound = owner.refresh(); (await next("identities.list")).ok({ identities: [{ ...identity, bound_at: "two" }] }); await rebound;
  assert.equal(owner.getSnapshot().code, null);
  const expired = owner.createCode(); (await next("identities.pairing.create")).ok({ pairing_id: "expired", code: "EXPIRED", expires_at: "2000-01-01T00:00:00Z" }); await expired;
  assert.equal(owner.getSnapshot().code, null);
  owner.dispose();
});
