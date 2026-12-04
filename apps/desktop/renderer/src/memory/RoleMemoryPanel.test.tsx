import assert from "node:assert/strict";
import { before, test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientApplicationProvider } from "../../../../client/src/application/ClientApplication";
import { roleHarness } from "../../../../client/src/roles/roleTestHarness";

let RoleMemoryPanel: typeof import("./RoleMemoryPanel").RoleMemoryPanel;
before(async () => {
  const environment = await mountTestComponent(null);
  ({ RoleMemoryPanel } = await import("./RoleMemoryPanel"));
  await environment.cleanup();
});

test("Windows memory uses the public provider and role reads without a private plugin roster", async () => {
  const h = roleHarness();
  const view = await mountTestComponent(<ClientApplicationProvider services={h.services}><RoleMemoryPanel roleId="mira" bridgeReady /></ClientApplicationProvider>);
  try {
    await act(async () => (await h.next("memory.provider")).ok({ plugin_id: "other_memory", provider_revision: "activation", status: "ready", error: "" }));
    const documents = await h.next("roles.memory.documents"), list = await h.next("roles.memory.semantic.list");
    assert.deepEqual(documents.payload, { role_id: "mira", provider_revision: "activation" });
    await act(async () => {
      documents.ok({ role_id: "mira", provider_revision: "activation", documents: [{ name: "SELF.md", status: "ready", content: "remembered self" }] });
      list.ok({ role_id: "mira", provider_revision: "activation", status: "ready", items: [{ id: "one", summary: "memory from actual provider" }], total: 1 });
    });
    assert.match(view.container.textContent ?? "", /memory from actual provider/);
    const self = Array.from(view.container.querySelectorAll("button")).find(item => item.textContent === "自我")!;
    await act(async () => self.click());
    assert.match(view.container.textContent ?? "", /remembered self/);
    assert.deepEqual(h.pending, []);
  } finally { await view.cleanup(); }
});

test("provider failure is retryable and disabled memory never starts role reads", async () => {
  const h = roleHarness();
  const view = await mountTestComponent(<ClientApplicationProvider services={h.services}><RoleMemoryPanel roleId="mira" bridgeReady /></ClientApplicationProvider>);
  try {
    await act(async () => (await h.next("memory.provider")).reject(new Error("provider unavailable")));
    assert.match(view.container.textContent ?? "", /provider unavailable/);
    await act(async () => view.container.querySelector<HTMLButtonElement>("button")!.click());
    await act(async () => (await h.next("memory.provider")).ok({ plugin_id: null, provider_revision: null, status: "disabled", error: "" }));
    assert.match(view.container.textContent ?? "", /记忆服务未启用/);
    assert.deepEqual(h.pending, []);
  } finally { await view.cleanup(); }
});
