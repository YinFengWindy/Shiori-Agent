import assert from "node:assert/strict";
import { before, test } from "node:test";
import React, { act, useMemo, useState } from "react";
import { changeInputValue, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientApplicationProvider } from "../../../../client/src/application/ClientApplication";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { ClientNavigationProvider, useClientNavigation } from "../../../../client/src/navigation/ClientNavigation";
import { createPhoneWorkspace } from "../../../../client/src/phone/phoneWorkspace";
import { roleHarness, testHost, testRole } from "../../../../client/src/roles/roleTestHarness";
import type { ClientAccount } from "../../../../client/src/api/responses.generated";
import { resetPluginEnabledStateForTests, setPluginEnabledSnapshot } from "../plugins/pluginEnabledStateStore";

let PhonePanel: typeof import("./PhonePanel").PhonePanel;
before(async () => {
  const environment = await mountTestComponent(null);
  ({ PhonePanel } = await import("./PhonePanel"));
  await environment.cleanup();
});

test("Windows phone skin wraps shared settings and keeps later typing protected until an accepted save settles", async () => {
  const h = roleHarness(), role = testRole("joye"), owner = createPhoneWorkspace(h.services), host = testHost();
  const account: ClientAccount = { id: "account", account_version: "one", plugin_id: "without_ui", platform: "without_ui", platform_account_id: "42", config_ref: "config", display_name: "Account", avatar_url: "", role_id: role.id, runtime_active: false, connection: "offline", capabilities: [], error: "", response_rules: { private_enabled: true, group_enabled: true, blocked_sender_ids: [], allow_full_tools: false } };
  setPluginEnabledSnapshot([]);
  owner.connect(true); owner.openRole(role.id);
  let navigation!: ReturnType<typeof useClientNavigation>;
  function Root() {
    const [open, setOpen] = useState(true), sources = useMemo(() => [owner.editorSource], []);
    navigation = useClientNavigation({ lifetime: "native-phone", editorSources: sources });
    return <ClientApplicationProvider services={h.services}><ClientHostProvider host={host}><ClientNavigationProvider navigation={navigation}>
      {open ? <PhonePanel role={role} owner={owner} retainedEditors={() => []} onClose={() => setOpen(false)} /> : null}
    </ClientNavigationProvider></ClientHostProvider></ClientApplicationProvider>;
  }
  const view = await mountTestComponent(<Root />);
  const named = (label: string) => {
    const found = Array.from(view.container.querySelectorAll("button")).find(item => item.textContent === label);
    assert.ok(found, `missing ${label}`); return found;
  };
  try {
    await act(async () => {
      (await h.next("accounts.list")).ok({ accounts: [account] });
      (await h.next("phone.conversations.list")).ok({ conversations: [] });
    });
    assert.ok(view.container.querySelector('[data-testid="phone-body"] time'));
    assert.ok(view.container.querySelector('[data-testid="phone-app-account"]'), "existing account has an app without registered plugin UI");
    await act(async () => view.container.querySelector<HTMLButtonElement>('[data-testid="phone-app-settings"]')!.click());
    await act(async () => (await h.next("phone.listening.defaults")).ok({ default_daily_cap: 10 }));
    const input = view.container.querySelector<HTMLInputElement>('input[inputmode="numeric"]')!;
    await changeInputValue(input, "20");
    await act(async () => named("保存").click());
    const save = await h.next("phone.listening.defaults.save");
    assert.deepEqual(save.payload, { default_daily_cap: 20 });
    await changeInputValue(input, "30");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    assert.equal(navigation.confirmation?.pending, true);
    await act(async () => { assert.equal(await navigation.confirmLeave(), false); });
    assert.equal(owner.getSnapshot().view.kind, "settings");
    await act(async () => save.ok({ default_daily_cap: 20 }));
    assert.equal(input.value, "30");
    await act(async () => { assert.equal(await navigation.confirmLeave(), true); });
    assert.equal(owner.getSnapshot().view.kind, "home");
    assert.ok(view.container.querySelector('[data-testid="phone-panel"]'), "first Back leaves settings, not the phone");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    assert.equal(view.container.querySelector('[data-testid="phone-panel"]'), null);
    assert.deepEqual(h.pending, []);
  } finally { await view.cleanup(); owner.dispose(); resetPluginEnabledStateForTests(); }
});
