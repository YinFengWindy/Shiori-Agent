import assert from "node:assert/strict";
import { before, test } from "node:test";
import React, { act, useMemo, useState } from "react";
import { changeInputValue, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { ClientAccount } from "../../../../client/src/api/responses.generated";
import { ClientApiError } from "../../../../client/src/api/clientApi";
import { ClientApplicationProvider } from "../../../../client/src/application/ClientApplication";
import { ClientNavigationProvider, useClientNavigation } from "../../../../client/src/navigation/ClientNavigation";
import { createAccountsController } from "../../../../client/src/accounts/accountsController";
import { roleHarness } from "../../../../client/src/roles/roleTestHarness";
import { pluginUiRegistry } from "../plugins/pluginUiRegistry";
import { resetPluginEnabledStateForTests, setPluginEnabledSnapshot } from "../plugins/pluginEnabledStateStore";
import { AccountDetailActions } from "./AccountDetailActions";

let RoleAccountsPanel: typeof import("./RoleAccountsPanel").RoleAccountsPanel;
before(async () => {
  const environment = await mountTestComponent(null);
  ({ RoleAccountsPanel } = await import("./RoleAccountsPanel"));
  await environment.cleanup();
});
const row: ClientAccount = {
  id: "account-1", account_version: "incarnation-1", plugin_id: "test-provider", platform: "test", platform_account_id: "101",
  config_ref: "credentials/101", display_name: "Owned", avatar_url: "", role_id: "role-1", runtime_active: true,
  connection: "online", capabilities: ["groups", "full_tools"], error: "",
  response_rules: { private_enabled: true, group_enabled: true, blocked_sender_ids: [], allow_full_tools: true },
};
function button(text: string) {
  const found = Array.from(document.querySelectorAll("button")).find(item => item.textContent === text || item.getAttribute("aria-label") === text);
  assert.ok(found, `Missing button: ${text}`); return found;
}
async function setup(accounts: ClientAccount[] = [row]) {
  setPluginEnabledSnapshot([{ id: row.plugin_id, enabled: true, state: "ACTIVE" }]);
  const harness = roleHarness(), owner = createAccountsController(harness.services);
  owner.connect(true); owner.openRole(row.role_id);
  let navigation!: ReturnType<typeof useClientNavigation>;
  function Root() {
    const sources = useMemo(() => [owner.editorSource], []);
    navigation = useClientNavigation({ lifetime: "account-shell", editorSources: sources });
    return <ClientApplicationProvider services={harness.services}><ClientNavigationProvider navigation={navigation}>
      <RoleAccountsPanel owner={owner} retainedEditors={() => owner.retainedEditors(row.role_id)} />
    </ClientNavigationProvider></ClientApplicationProvider>;
  }
  const view = await mountTestComponent(<Root />);
  await act(async () => (await harness.next("accounts.list")).ok({ accounts }));
  return { ...harness, owner, view, navigation: () => navigation, async cleanup() {
    await view.cleanup(); owner.dispose(); pluginUiRegistry.unregisterPlugin(row.plugin_id); resetPluginEnabledStateForTests();
  } };
}
function registerPlatform() {
  pluginUiRegistry.registerAccountDetail({ slot: "account.detail", pluginId: row.plugin_id, label: "Test", Icon: () => null,
    Component: function Platform({ account, roleId, onChanged }) {
      const [loggedOut, setLoggedOut] = useState(false);
      return <><p>{account ? `Existing ${account.id} ${account.configRef} ${roleId}` : "Explicit login"}</p>
        {account ? <AccountDetailActions actions={[{ label: loggedOut ? "已退出" : "退出登录", onClick: () => setLoggedOut(true) }]} />
          : <button onClick={() => onChanged(row.id)}>登录完成</button>}</>;
    },
  });
  setPluginEnabledSnapshot([{ id: row.plugin_id, enabled: true, state: "ACTIVE" }]);
}

test("Windows keeps SDK configRef and action portal while dirty/pending account state guards close", async () => {
  registerPlatform(); const h = await setup();
  try {
    await act(async () => h.view.container.querySelector<HTMLButtonElement>("button")!.click());
    assert.match(document.body.textContent ?? "", /Existing account-1 credentials\/101 role-1/);
    const logout = button("退出登录"), platform = document.querySelector('[aria-label="平台设置"]')!;
    assert.equal(platform.contains(logout), false, "SDK action is portalled into the actual danger zone");
    await act(async () => logout.click()); assert.ok(button("已退出"));
    const input = document.querySelector<HTMLTextAreaElement>('textarea')!;
    await changeInputValue(input, "first-peer");
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="关闭账号详情"]')!.click());
    assert.ok(h.navigation().confirmation); assert.ok(h.owner.getSnapshot().selected);
    await act(async () => h.navigation().cancelLeave());
    await act(async () => button("保存").click());
    const save = await h.next("accounts.rules.set");
    assert.deepEqual(save.payload, { role_id: row.role_id, account_id: row.id, account_version: row.account_version, patch: { blocked_sender_ids: ["first-peer"] } });
    await changeInputValue(input, "later-peer");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    assert.equal(h.navigation().confirmation?.pending, true);
    await act(async () => { assert.equal(await h.navigation().confirmLeave(), false); });
    await act(async () => save.ok({ account: { ...row, response_rules: { ...row.response_rules, blocked_sender_ids: ["first-peer"] } } }));
    await act(async () => (await h.next("accounts.list")).reject(new Error("refresh failed")));
    assert.match(document.body.textContent ?? "", /已保存/);
    assert.equal(input.value, "later-peer");
    await act(async () => { assert.equal(await h.navigation().confirmLeave(), true); });
    assert.equal(h.owner.getSnapshot().selected, null);
    assert.equal(h.pending.filter(item => item.method === "accounts.rules.set").length, 0);
    const retainedRow = h.view.container.querySelector<HTMLButtonElement>('button[aria-label^="Owned，"]')!;
    assert.ok(retainedRow && !retainedRow.disabled, "loaded accounts stay selectable after refresh fails");
    await act(async () => retainedRow.click());
    assert.equal(h.owner.getSnapshot().selected?.kind, "existing");
  } finally { await h.cleanup(); }
});

test("a created ID survives refresh failure and a missing existing account never re-enters login", async () => {
  registerPlatform(); const h = await setup([]);
  try {
    await act(async () => button("添加 Test 账号").click());
    assert.match(document.body.textContent ?? "", /Explicit login/);
    await act(async () => button("登录完成").click());
    await act(async () => (await h.next("accounts.list")).reject(new Error("read unavailable")));
    assert.match(document.body.textContent ?? "", /账号已创建，详情读取失败/);
    assert.doesNotMatch(document.body.textContent ?? "", /Explicit login/);
    await act(async () => button("重试").click());
    await act(async () => (await h.next("accounts.list")).ok({ accounts: [row] }));
    assert.match(document.body.textContent ?? "", /Existing account-1/);
    let refresh!: ReturnType<typeof h.owner.refresh>;
    await act(async () => { refresh = h.owner.refresh(); });
    await act(async () => { (await h.next("accounts.list")).ok({ accounts: [] }); await refresh; });
    assert.match(document.body.textContent ?? "", /账号已失效/);
    assert.doesNotMatch(document.body.textContent ?? "", /Explicit login|Existing account-1/);
  } finally { await h.cleanup(); }
});

test("account deletion preserves confirmation after a known rejection and refreshes after completion", async () => {
  const h = await setup();
  try {
    await act(async () => h.view.container.querySelector<HTMLButtonElement>("button")!.click());
    await act(async () => button("删除账号").click());
    await act(async () => button("确认删除").click());
    assert.equal(h.owner.editorSource.getSnapshot()[0].pending, true);
    const failure = await h.next("accounts.delete");
    await act(async () => failure.reject(new ClientApiError("deletion rejected", "account_busy", "rejected")));
    await act(async () => (await h.next("accounts.list")).ok({ accounts: [row] }));
    assert.match(document.body.textContent ?? "", /deletion rejected/);
    assert.equal(h.owner.getSnapshot().selected?.kind, "existing");
    await act(async () => button("确认删除").click());
    const success = await h.next("accounts.delete");
    await act(async () => success.ok({ account_id: row.id, account_version: row.account_version }));
    await act(async () => (await h.next("accounts.list")).ok({ accounts: [] }));
    assert.equal(h.owner.getSnapshot().selected, null);
    assert.match(h.view.container.textContent ?? "", /暂无可用渠道/);
  } finally { await h.cleanup(); }
});
