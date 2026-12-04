import React from "react";
import { SettingsToggleField, textareaClass } from "@yinfengwindy/shiori-sdk";
import { InlineError } from "../shared/feedback/InlineError";
import { compactPrimaryButtonClass } from "../shared/styles";
import type { AccountsController, AccountRuleEditor } from "./accountsController";
/** Controlled root draft; typing after submission survives acknowledgments and refreshes. */
export function AccountResponseRulesEditor({ owner, editor }: { owner: AccountsController; editor: AccountRuleEditor }) {
  const { account, draft } = editor, fixed = account.capabilities.includes("fixed_peer");
  const locked = editor.stale || editor.unknown;
  function toggle(field: "private_enabled" | "group_enabled" | "allow_full_tools", value: boolean) {
    owner.updateRules(editor.identity, { [field]: value });
    void owner.saveRules(editor.identity);
  }
  return <section className="grid gap-4" aria-label="响应规则" aria-busy={editor.pending || undefined}>
    <h3 className="text-body font-medium">响应规则</h3>
    {editor.error ? <InlineError message={editor.error} /> : null}
    {editor.stale ? <InlineError message="账号已失效，请返回列表重新选择" /> : null}
    {editor.notice ? <p role="status" className="text-body-sm text-ink-muted">{editor.notice}</p> : null}
    {!fixed ? <SettingsToggleField label="私聊启用" checked={draft.private_enabled} disabled={locked} onChange={value => toggle("private_enabled", value)} /> : null}
    {!fixed && account.capabilities.includes("groups") ? <SettingsToggleField label="群聊启用" checked={draft.group_enabled} disabled={locked} onChange={value => toggle("group_enabled", value)} /> : null}
    {account.capabilities.includes("full_tools") ? <SettingsToggleField label="允许完整工具权限" checked={draft.allow_full_tools} disabled={locked} onChange={value => toggle("allow_full_tools", value)} /> : null}
    {!fixed ? <label className="grid gap-2 text-body-sm">黑名单成员 ID<textarea className={textareaClass} rows={3} value={draft.blockedText} disabled={locked} onChange={event => owner.updateRules(editor.identity, { blockedText: event.target.value })} onBlur={() => { void owner.saveRules(editor.identity); }} /></label> : null}
    <div className="flex justify-end"><button className={compactPrimaryButtonClass} disabled={locked || editor.pending} onClick={() => { void owner.saveRules(editor.identity); }}>{editor.pending ? "保存中…" : "保存"}</button></div>
  </section>;
}
