import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientAccount } from "../api/responses.generated";
import { roleHarness } from "../roles/roleTestHarness";
import { createAccountsController } from "./accountsController";
import { createClientLeaveGuard } from "../navigation/clientLeaveGuard";
const account = (version = "v1"): ClientAccount => ({ id: "a", account_version: version, plugin_id: "qq", platform: "qq", platform_account_id: "42", config_ref: "opaque", display_name: "A", avatar_url: "", role_id: "joye", runtime_active: true, connection: "online", capabilities: ["groups", "full_tools"], error: "", response_rules: { private_enabled: true, group_enabled: true, blocked_sender_ids: ["old"], allow_full_tools: true } });
async function setup() {
  const harness = roleHarness();
  harness.services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  const owner = createAccountsController(harness.services);
  owner.connect(true); owner.openRole("joye");
  (await harness.next("accounts.list")).ok({ accounts: [account()] });
  await new Promise<void>(resolve => setImmediate(resolve));
  owner.openAccount(account());
  return { ...harness, owner, identity: owner.getSnapshot().editors[0].identity };
}
test("account patch preserves false/empty and later typing; persisted success stays saved when refresh fails", async () => {
  const { owner, next, identity } = await setup();
  owner.updateRules(identity, { allow_full_tools: false, blockedText: "" });
  const saving = owner.saveRules(identity), call = await next("accounts.rules.set");
  assert.deepEqual(call.payload.patch, { allow_full_tools: false, blocked_sender_ids: [] });
  assert.equal(call.payload.account_version, "v1");
  owner.updateRules(identity, { blockedText: "later" });
  call.ok({ account: { ...account(), response_rules: { ...account().response_rules, blocked_sender_ids: [], allow_full_tools: false } } });
  (await next("accounts.list")).reject(new Error("read offline"));
  assert.equal(await saving, true);
  const editor = owner.getSnapshot().editors[0];
  assert.equal(editor.draft.blockedText, "later");
  assert.equal(editor.draft.allow_full_tools, false);
  assert.equal(editor.notice, "已保存");
  assert.match(owner.getSnapshot().error, /read offline/);
  assert.equal(owner.editorSource.getSnapshot()[0].dirty, true);
  owner.dispose();
});

test("same-connection gaps reconcile reads without retiring accepted rules or deletion", async () => {
  const { owner, services, next, pending, identity } = await setup();
  const tick = () => new Promise<void>(resolve => setImmediate(resolve));
  async function settleReads(accounts: ClientAccount[]) {
    for (let attempt = 0; attempt < 5; attempt++) {
      await tick();
      while (pending.some(item => item.method === "accounts.list")) (await next("accounts.list")).ok({ accounts });
    }
  }
  const gap = (watermark: number) => services.sessions.receive({ method: "accounts.updated", connection_id: "connection", epoch: "epoch", watermark, payload: { account_id: "a" } });
  try {
    owner.updateRules(identity, { private_enabled: false });
    const saving = owner.saveRules(identity), write = await next("accounts.rules.set");
    gap(2);
    assert.equal(owner.getSnapshot().editors[0].pending, true);
    assert.equal(owner.getSnapshot().editors[0].unknown, false);
    owner.updateRules(identity, { blockedText: "typed later" });
    const saved = { ...account(), response_rules: { ...account().response_rules, private_enabled: false } };
    write.ok({ account: saved }); await settleReads([saved]);
    assert.equal(await saving, true);
    assert.equal(owner.getSnapshot().editors[0].notice, "已保存");
    assert.equal(owner.getSnapshot().editors[0].draft.blockedText, "typed later");
    owner.requestDelete(saved);
    const deleting = owner.confirmDelete(), deletion = await next("accounts.delete");
    gap(4);
    assert.equal(owner.getSnapshot().deleting, true);
    assert.equal(owner.getSnapshot().deletionUnknown, false);
    deletion.ok({ account_id: "a", account_version: "v1" }); await settleReads([]);
    assert.equal(await deleting, true);
    assert.equal(owner.getSnapshot().deletion, null);
    assert.equal(owner.getSnapshot().editors.length, 0);
  } finally { owner.dispose(); services.sessions.disconnect(); }
});
test("replacement accounts never become creation or inherit old rule drafts", async () => {
  const { owner, next, identity } = await setup();
  owner.updateRules(identity, { blockedText: "local" });
  const saving = owner.saveRules(identity), oldWrite = await next("accounts.rules.set");
  const refreshing = owner.refresh();
  (await next("accounts.list")).ok({ accounts: [account("v2")] });
  await refreshing;
  assert.deepEqual(owner.getSnapshot().selected, { kind: "existing", accountId: "a", version: "v1" });
  assert.equal(owner.getSnapshot().editors[0].stale, true);
  oldWrite.ok({ account: account("v1") });
  assert.equal(await saving, false);
  assert.equal(owner.getSnapshot().accounts?.[0].account_version, "v2");
  assert.equal(await owner.saveRules(identity), false);
  owner.openAccount(account("v2"));
  assert.notEqual(owner.getSnapshot().editors[1].identity, identity);
  assert.equal(owner.getSnapshot().editors[1].draft.blockedText, "old");
  owner.dispose();
});

test("history targets restore only an exact loaded incarnation, including a target awaiting its role read", async () => {
  const { owner, next, identity } = await setup();
  try {
    owner.closeEditor(identity);
    owner.openAccountTarget({ accountId: "a", version: "v1" });
    const restored = owner.getSnapshot().editors[0].identity;
    assert.notEqual(restored, identity);
    owner.openAccountTarget({ accountId: "a", version: "v1" });
    assert.equal(owner.getSnapshot().editors[0].identity, restored);
    owner.closeRole("joye");
    owner.openRole("other");
    owner.openAccountTarget({ accountId: "a", version: "v1" });
    assert.equal(owner.getSnapshot().editors.length, 0);
    (await next("accounts.list")).ok({ accounts: [{ ...account(), role_id: "other" }] });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(owner.getSnapshot().editors[0].account.role_id, "other");
    owner.closeRole("other");
    owner.openAccountTarget({ accountId: "a", version: "missing" });
    const refreshing = owner.refresh();
    (await next("accounts.list")).ok({ accounts: [{ ...account("v2"), role_id: "other" }] }); await refreshing;
    assert.deepEqual(owner.getSnapshot().selected, { kind: "existing", accountId: "a", version: "missing" });
    assert.equal(owner.getSnapshot().editors.length, 0);
    owner.openAccountTarget({ accountId: "deleted", version: "v1" });
    assert.deepEqual(owner.getSnapshot().selected, { kind: "existing", accountId: "deleted", version: "v1" });
    assert.equal(owner.getSnapshot().editors.length, 0);
  } finally { owner.dispose(); }
});
test("unknown field writes can discard local state and close without replay; reopening preserves unknown action", async () => {
  const { owner, next, identity } = await setup();
  owner.updateRules(identity, { blockedText: "local" });
  const saving = owner.saveRules(identity);
  (await next("accounts.rules.set")).reject(new Error("connection lost"));
  assert.equal(await saving, false);
  const guard = createClientLeaveGuard(() => ({ lifetime: "scope", editorSources: [owner.editorSource] }));
  const leaving = guard.request({ retainedEditors: [], commit() { owner.closeEditor(identity); } });
  assert.equal(await guard.confirmLeave(), true);
  assert.equal(await leaving, true);
  assert.equal(owner.editorSource.getSnapshot().length, 0);
  owner.openAccount(account());
  const reopened = owner.getSnapshot().editors[0];
  assert.notEqual(reopened.identity, identity);
  assert.equal(reopened.unknown, true);
  assert.equal(await owner.saveRules(reopened.identity), false);
  owner.dispose();
});

test("accepted account deletion protects its editor and remains guarded after disconnect and reopen", async () => {
 const { owner, services, next, pending, identity } = await setup();
 owner.requestDelete(account());
 const deleting = owner.confirmDelete(), request = await next("accounts.delete");
 assert.equal(owner.editorSource.getSnapshot()[0].pending, true);
 await assert.rejects(async () => owner.editorSource.getSnapshot()[0].discard(), /尚未完成/);
 assert.throws(() => owner.closeEditor(identity), /确认/);
 services.sessions.disconnect();
 request.reject(new Error("lost cleanup response"));
 assert.equal(await deleting, false);
 services.sessions.resetConnection({ connectionId: "new", epoch: "epoch" });
 (await next("accounts.list")).ok({ accounts: [account()] });
 await new Promise<void>(resolve => setImmediate(resolve));
 owner.requestDelete(account());
 assert.equal(await owner.confirmDelete(), false);
 assert.equal(pending.some(item => item.method === "accounts.delete"), false);
 owner.dispose();
});
