import assert from "node:assert/strict";
import { test } from "node:test";
import type { AccountSnapshot } from "@yinfengwindy/shiori-sdk";
import { phoneApps } from "./phonePresentation";

const account = (id: string, patch: Partial<AccountSnapshot> = {}): AccountSnapshot => ({
  id, pluginId: "qq", platform: "qq", platformAccountId: id, configRef: id,
  displayName: "", avatarUrl: "", roleId: "mira",
  runtimeActive: true, connection: "online", capabilities: [], error: "",
  responseRules: { privateEnabled: true, groupEnabled: true, blockedSenderIds: [] },
  ...patch,
});

test("home screen shows every account of the role, offline ones marked, named by their channel", () => {
  const Icon = () => null;
  const channels: Record<string, { label: string; Icon?: typeof Icon }> = {
    qq: { label: "QQ", Icon },
    feishu: { label: "飞书 / Lark" },
  };
  const apps = phoneApps([
    account("qq:1"),
    account("feishu:4", { pluginId: "feishu", platform: "feishu", runtimeActive: false }),
    account("qq:3", { roleId: "other" }),
    account("telegram:2", { pluginId: "telegram", platform: "telegram", connection: "offline" }),
  ], "mira", (pluginId) => channels[pluginId]);

  assert.deepEqual(apps, [
    { accountId: "qq:1", label: "QQ", accountName: "qq:1", Icon, offline: false },
    // The registered channel label, as the role page shows it, not the platform id.
    { accountId: "feishu:4", label: "飞书 / Lark", accountName: "feishu:4", Icon: undefined, offline: true },
    // A plugin whose UI registered no channel label is word-cased, never shown raw.
    { accountId: "telegram:2", label: "Telegram", accountName: "telegram:2", Icon: undefined, offline: true },
  ]);
});
