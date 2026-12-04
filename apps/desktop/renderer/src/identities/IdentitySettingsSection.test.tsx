import assert from "node:assert/strict";
import { before, test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientApplicationProvider } from "../../../../client/src/application/ClientApplication";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import type { ClientIdentity } from "../../../../client/src/api/responses.generated";
import { roleHarness, testHost, testResource } from "../../../../client/src/roles/roleTestHarness";
import { TestClientNavigation } from "../shared/testing/clientNavigation";
import { pluginUiRegistry } from "../plugins/pluginUiRegistry";

let IdentitySettingsSection: typeof import("./IdentitySettingsSection").IdentitySettingsSection;
before(async () => {
  const environment = await mountTestComponent(null);
  ({ IdentitySettingsSection } = await import("./IdentitySettingsSection"));
  await environment.cleanup();
});
const identity: ClientIdentity = { id: "binding", plugin_id: "qq", user_id: "101", scope: "platform", account_id: "", bound_at: "2026-09-29T08:00:00Z", avatar_abs: null, avatar_resource: null };
function button(root: ParentNode, text: string) {
  const found = Array.from(root.querySelectorAll("button")).find(item => item.textContent === text);
  assert.ok(found, `missing ${text}`); return found;
}
async function setup(identities: ClientIdentity[] = []) {
  const h = roleHarness(), host = testHost();
  h.services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  let watermark = 0;
  pluginUiRegistry.registerAccountDetail({ slot: "account.detail", pluginId: "qq", label: "QQ", Component: () => null });
  const element = () => <ClientApplicationProvider services={h.services}><ClientHostProvider host={host}><TestClientNavigation><IdentitySettingsSection /></TestClientNavigation></ClientHostProvider></ClientApplicationProvider>;
  const view = await mountTestComponent(element());
  await act(async () => (await h.next("identities.list")).ok({ identities }));
  return { ...h, view, element, async updated(next: ClientIdentity[]) {
    await act(async () => {
      assert.equal(h.services.sessions.receive({ type: "event", method: "identities.updated", payload: {}, connection_id: "connection", epoch: "epoch", watermark: ++watermark }), true);
      (await h.next("identities.list")).ok({ identities: next });
    });
  }, async cleanup() { await view.cleanup(); pluginUiRegistry.unregisterPlugin("qq"); } };
}

test("Windows identity metadata and avatar resources survive public identity refresh without a private account list", async () => {
  const h = await setup([identity]);
  try {
    assert.match(h.view.container.querySelector("li")?.textContent ?? "", /QQ · 101.*全平台/);
    await h.updated([identity, { ...identity, id: "account-binding", user_id: "102", scope: "account", account_id: "acc-1", account_label: "小栞", avatar_abs: "private/cache.png", avatar_resource: testResource("identity-avatar") }]);
    const rows = h.view.container.querySelectorAll("li");
    assert.match(rows[1].textContent ?? "", /仅 小栞/);
    assert.equal(rows[1].querySelector("img")?.getAttribute("src"), "asset://identity-avatar");
    assert.ok(h.services.resources.get("identity-avatar"));
    assert.deepEqual(h.pending, []);
  } finally { await h.cleanup(); }
});

test("a known-chat refresh retains the code, a rebind clears it, and closing the page cannot revive a late secret", async () => {
  const h = await setup([identity]);
  const code = () => h.view.container.querySelector('[data-testid="pairing-code"]')?.textContent;
  try {
    await act(async () => button(h.view.container, "生成配对码").click());
    await act(async () => (await h.next("identities.pairing.create")).ok({ pairing_id: "pair", code: "ABCD2345", expires_at: new Date(Date.now() + 600000).toISOString() }));
    assert.equal(code(), "ABCD2345");
    await h.updated([identity]); assert.equal(code(), "ABCD2345");
    await h.updated([{ ...identity, bound_at: "2026-12-04T08:00:00Z" }]); assert.equal(code(), undefined);
    await act(async () => button(h.view.container, "生成配对码").click());
    const late = await h.next("identities.pairing.create");
    await h.view.render(null);
    await act(async () => late.ok({ pairing_id: "late", code: "MUST-NOT-RETURN", expires_at: new Date(Date.now() + 600000).toISOString() }));
    await h.view.render(h.element());
    await act(async () => (await h.next("identities.list")).ok({ identities: [identity] }));
    assert.equal(code(), undefined);
  } finally { await h.cleanup(); }
});

test("unbinding waits for the real confirmation and refreshes after its acknowledged identity", async () => {
  const h = await setup([identity]);
  try {
    await act(async () => button(h.view.container, "解除绑定").click());
    const dialog = document.querySelector('[role="dialog"]')!;
    assert.match(dialog.textContent ?? "", /101/);
    assert.equal(h.pending.some(item => item.method === "identities.unbind"), false);
    await act(async () => button(dialog, "解除绑定").click());
    const unbind = await h.next("identities.unbind"); assert.deepEqual(unbind.payload, { identity_id: "binding" });
    await act(async () => unbind.ok({ identity_id: "binding" }));
    await act(async () => (await h.next("identities.list")).ok({ identities: [] }));
    assert.equal(h.view.container.querySelector("li"), null);
  } finally { await h.cleanup(); }
});
