import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import type { AccountSnapshot } from "@yinfengwindy/shiori-sdk";
import { changeInputValue, createFakeHostServices, createFakePluginClient, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { TelegramAccountDetail } from "./TelegramAccountDetail";

const account: AccountSnapshot = {
  id: "telegram:123", pluginId: "telegram", platform: "telegram", platformAccountId: "123", configRef: "123",
  displayName: "First Bot", avatarUrl: "", roleId: "mira",
  runtimeActive: true, connection: "online", capabilities: [], error: "",
  responseRules: { privateEnabled: true, groupEnabled: true, blockedSenderIds: [] },
};

type Call = { name: string; payload?: Record<string, unknown> };

function rpc(calls: Call[], fail = () => false) {
  return createFakePluginClient({ call: async <T,>(name: string, payload?: Record<string, unknown>) => {
    calls.push({ name, payload });
    if (name === "account.credential") return { token: "${TEST_BOT_TOKEN}" } as T;
    if (name === "known.list") return { chats: [] } as T;
    if (name === "identity.get") return {} as T;
    if (fail()) throw new Error("Bot Token 验证失败");
    return { account_id: "telegram:456" } as T;
  } });
}

const button = (container: HTMLElement, label: string) => Array.from(container.querySelectorAll<HTMLButtonElement>("button"))
  .find((item) => item.textContent === label);

test("a new Bot is saved for the role through the plugin, and a failure stays in the form", async () => {
  const calls: Call[] = [];
  let failing = true;
  let changedId = "";
  const view = await mountTestComponent(
    <TelegramAccountDetail account={null} roleId="mira" onChanged={(id) => { changedId = id ?? ""; }}
      client={rpc(calls, () => failing)} host={createFakeHostServices().host} />,
  );
  try {
    const input = view.container.querySelector<HTMLInputElement>('input[type="password"]');
    assert.ok(input);
    await changeInputValue(input, "456:new");
    await act(async () => button(view.container, "连接")?.click());
    assert.match(view.container.textContent ?? "", /验证失败/);
    assert.equal(changedId, "");
    failing = false;
    await act(async () => button(view.container, "连接")?.click());
    assert.deepEqual(calls.at(-1), { name: "bot.save", payload: { role_id: "mira", token: "456:new" } });
    assert.equal(changedId, "telegram:456");
  } finally {
    await view.cleanup();
  }
});

test("a connected Bot is disconnected, an offline one reconnects without a new Token", async () => {
  const calls: Call[] = [];
  const online = await mountTestComponent(
    <TelegramAccountDetail account={account} roleId="mira" onChanged={() => undefined}
      client={rpc(calls)} host={createFakeHostServices().host} />,
  );
  try {
    await act(async () => button(online.container, "断开连接")?.click());
    assert.deepEqual(calls.at(-1), { name: "bot.disconnect", payload: { account_id: "telegram:123", role_id: "mira" } });
  } finally {
    await online.cleanup();
  }
  const offline = await mountTestComponent(
    <TelegramAccountDetail account={{ ...account, connection: "offline" }} roleId="mira" onChanged={() => undefined}
      client={rpc(calls)} host={createFakeHostServices().host} />,
  );
  try {
    const token = offline.container.querySelector<HTMLInputElement>('input[type="password"]');
    assert.equal(token?.value, "${TEST_BOT_TOKEN}");
    await act(async () => button(offline.container, "连接")?.click());
    assert.deepEqual(calls.at(-1), { name: "bot.save", payload: { role_id: "mira", account_id: "telegram:123" } });
  } finally {
    await offline.cleanup();
  }
});

test("switching roles hides the field and ignores a previous account's late credential", async () => {
  let finishFirst!: (reply: { token: string }) => void;
  const first = new Promise<{ token: string }>(resolve => { finishFirst = resolve; });
  const client = createFakePluginClient({ call: async <T,>(name: string, payload?: Record<string, unknown>) => {
    if (name === "known.list") return { chats: [] } as T;
    if (name !== "account.credential") return {} as T;
    if (payload?.role_id === "mira" && payload.account_id === account.id) return await first as T;
    assert.deepEqual(payload, { role_id: "other", account_id: "telegram:456" });
    return { token: "${SECOND_TOKEN}" } as T;
  } });
  const host = createFakeHostServices().host;
  const render = (selected: AccountSnapshot) => <TelegramAccountDetail account={selected} roleId={selected.roleId!}
    host={host} client={client} onChanged={() => undefined} />;
  const view = await mountTestComponent(render(account));
  try {
    await act(async () => view.container.querySelector<HTMLButtonElement>('button[aria-label="显示密钥"]')?.click());
    await view.render(render({ ...account, id: "telegram:456", configRef: "456", platformAccountId: "456", roleId: "other" }));
    await act(async () => finishFirst({ token: "first-account-literal" }));
    const input = view.container.querySelector<HTMLInputElement>('input[type="password"]');
    assert.equal(input?.value, "${SECOND_TOKEN}");
    await act(async () => view.container.querySelector<HTMLButtonElement>('button[aria-label="显示密钥"]')?.click());
    assert.equal(input.type, "text");
    assert.equal(input.value, "${SECOND_TOKEN}");
  } finally { await view.cleanup(); }
});
