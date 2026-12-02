import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsHarness } from "../settings/settingsTestHarness";
import { testRole } from "../roles/roleTestHarness";
import { createOnboardingController } from "./useOnboardingController";
import { onboardingKeys, onboardingStorageKey } from "./onboardingState";

test("first-run metadata waits for identity and completion waits for actual workspace entry even without models", async () => {
  const h = await settingsHarness();
  const values = new Map<string, string>(), reads: string[] = [];
  const storage = { getItem(key: string) { reads.push(key); return values.get(key) ?? null; }, setItem(key: string, value: string) { values.set(key, value); } };
  let enter = false;
  const host = { scope: "instance:device", sessionId: "tab", storage, sessionStorage: storage, migrateWindowsProgress: true,
    enterWorkspace: async () => enter, reconnect: async () => {} };
  const empty = createOnboardingController(h.services, h.controller, { ...host, scope: "", sessionId: "" });
  empty.connect(false); empty.skip();
  assert.equal(await empty.refresh(), null);
  assert.deepEqual(reads, []); assert.equal(values.size, 0);
  empty.dispose();
  const owner = createOnboardingController(h.services, h.controller, host);
  owner.connect(true);
  const loading = owner.refresh(), settings = await h.next("settings.read"), roles = await h.next("roles.list");
  settings.ok(h.snapshot); roles.ok({ roles: [] }); await loading;
  assert.equal(owner.getSnapshot().progress?.completed, false);
  assert.equal(values.has(`${onboardingStorageKey}:`), false);
  const role = testRole();
  for (const succeeds of [false, true]) {
    enter = succeeds;
    const entering = owner.enterWorkspace(role), read = await h.next("settings.read"), list = await h.next("roles.list");
    read.ok(h.snapshot); list.ok({ roles: [role] }); await entering;
    assert.equal(owner.getSnapshot().progress?.completed, succeeds);
  }
  assert.equal(JSON.parse(values.get(onboardingKeys(host.scope).progress)!).completed, true);
  owner.dispose(); h.controller.revoke();
});
