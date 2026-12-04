import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientApplicationProvider } from "../application/ClientApplication";
import { roleHarness } from "../roles/roleTestHarness";
import { useRoleDeletionAccounts } from "./useRoleDeletionAccounts";

test("role deletion waits for the public scoped account lookup and retries failures", async () => {
  const { services, next } = roleHarness();
  function Probe() {
    const result = useRoleDeletionAccounts("mira");
    return <><output>{result.status}:{result.accounts.length}:{result.error}</output><button onClick={result.retry}>重试</button></>;
  }
  const view = await mountTestComponent(<ClientApplicationProvider services={services}><Probe /></ClientApplicationProvider>);
  try {
    assert.equal(view.container.querySelector("output")?.textContent, "loading:0:");
    const failed = await next("accounts.list");
    assert.deepEqual(failed.payload, { role_id: "mira" });
    await act(async () => failed.reject(new Error("bridge down")));
    assert.match(view.container.querySelector("output")?.textContent ?? "", /error:0:.*bridge down/);
    await act(async () => view.container.querySelector("button")?.click());
    assert.equal(view.container.querySelector("output")?.textContent, "loading:0:");
    const retry = await next("accounts.list");
    await act(async () => retry.ok({ accounts: [{ id: "telegram:1", account_version: "incarnation", role_id: "mira", plugin_id: "telegram", platform: "telegram",
      platform_account_id: "1", config_ref: "1", display_name: "", avatar_url: "", runtime_active: true,
      connection: "online", capabilities: [], error: "", response_rules: { private_enabled: true, group_enabled: true, blocked_sender_ids: [] } }] }));
    assert.equal(view.container.querySelector("output")?.textContent, "ready:1:");
    await act(async () => services.sessions.disconnect());
    assert.equal(view.container.querySelector("output")?.textContent, "loading:0:");
  } finally { await view.cleanup(); }
});
