import type { AccountSnapshot } from "@yinfengwindy/shiori-sdk";
import type { ClientAccount, ClientAccountRules } from "../api/responses.generated";
import type { ClientAccountRulesPatch } from "../api/requests.generated";
/** Exact public account incarnation, used for draft and action ownership. */
export const accountKey = (account: Pick<ClientAccount, "role_id" | "id" | "account_version">) => JSON.stringify([account.role_id, account.id, account.account_version]);
/** Preserve the complete SDK display/slot contract without inventing an incarnation. */
export function accountSnapshot(account: ClientAccount): AccountSnapshot {
  return { id: account.id, pluginId: account.plugin_id, platform: account.platform, platformAccountId: account.platform_account_id, configRef: account.config_ref, displayName: account.display_name, avatarUrl: account.avatar_url, roleId: account.role_id, runtimeActive: account.runtime_active, connection: account.connection, capabilities: account.capabilities, error: account.error,
    responseRules: { privateEnabled: account.response_rules.private_enabled, groupEnabled: account.response_rules.group_enabled, blockedSenderIds: account.response_rules.blocked_sender_ids, allowFullTools: account.response_rules.allow_full_tools === true } };
}
/** Local text stays editable while writes and refreshes run. */
export function accountRuleDraft(rules: ClientAccountRules) { return { private_enabled: rules.private_enabled, group_enabled: rules.group_enabled, allow_full_tools: rules.allow_full_tools === true, blockedText: rules.blocked_sender_ids.join("\n") }; }
export type AccountRuleDraft = ReturnType<typeof accountRuleDraft>;
/** Submit only changed fields; false and empty arrays are intentional values. */
export function accountRulePatch(baseline: ClientAccountRules, draft: AccountRuleDraft): ClientAccountRulesPatch {
  const patch: ClientAccountRulesPatch = {};
  if (draft.private_enabled !== baseline.private_enabled) patch.private_enabled = draft.private_enabled;
  if (draft.group_enabled !== baseline.group_enabled) patch.group_enabled = draft.group_enabled;
  if (draft.allow_full_tools !== (baseline.allow_full_tools === true)) patch.allow_full_tools = draft.allow_full_tools;
  const ids = draft.blockedText.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  if (JSON.stringify(ids) !== JSON.stringify(baseline.blocked_sender_ids)) patch.blocked_sender_ids = ids;
  return patch;
}
/** Retire unchanged submitted fields, preserving edits typed after submission. */
export function mergeAccountRuleDraft(current: AccountRuleDraft, previous: AccountRuleDraft, saved: AccountRuleDraft): AccountRuleDraft {
  return { private_enabled: current.private_enabled === previous.private_enabled ? saved.private_enabled : current.private_enabled,
    group_enabled: current.group_enabled === previous.group_enabled ? saved.group_enabled : current.group_enabled,
    allow_full_tools: current.allow_full_tools === previous.allow_full_tools ? saved.allow_full_tools : current.allow_full_tools,
    blockedText: current.blockedText === previous.blockedText ? saved.blockedText : current.blockedText };
}
