import React from "react";
import { Select, SettingsField, settingsInputClass, textareaClass } from "@yinfengwindy/shiori-sdk";
import type { ClientProtectedField } from "../api/responses.generated";
import { SettingsSecretInput } from "../settings/SettingsFieldPrimitives";
import type { PluginConfigController, PluginConfigEditor } from "./pluginConfigController";
import { configPathKey } from "./pluginConfigDraft";

/** Explicit edits never display a persisted secret, reference name or mask as its value. */
export function PluginProtectedField({ owner, editor, path, metadata, label, hint, json = false }: {
  owner: PluginConfigController; editor: PluginConfigEditor; path: (string | number)[];
  metadata?: ClientProtectedField; label: string; hint?: string; json?: boolean;
}) {
  const input = editor.draft.protected[configPathKey(path)];
  const action = input?.edit.action ?? "keep", format = input?.format ?? (json ? "json" : "text");
  const status = !metadata ? "新字段" : !metadata.configured ? "未配置"
    : metadata.available === null ? "已配置 · 可用性未知"
      : metadata.available ? (metadata.kind === "reference" ? "已配置引用 · 可用" : "已配置") : "已配置 · 不可用";
  return <SettingsField label={label} hint={hint} layout="stack">
    <div className="grid gap-2">
      <span className="text-caption text-ink-muted">{status}{metadata?.opaque ? " · 内容不披露" : ""}</span>
      <Select aria-label={`${label}的操作`} className={settingsInputClass} value={action}
        options={[{ value: "keep", label: "保留" }, { value: "replace", label: "替换" }, { value: "clear", label: "清空" }]}
        onValueChange={value => { if (value === "keep" || value === "replace" || value === "clear") owner.editProtected(editor.identity, path, value, input?.text ?? "", format); }} />
      {action === "replace" ? <>
        {json || metadata?.opaque ? <Select aria-label={`${label}的替换格式`} className={settingsInputClass} value={format}
          options={[{ value: "text", label: "文本" }, { value: "json", label: "JSON" }]}
          onValueChange={value => { if (value === "text" || value === "json") owner.editProtected(editor.identity, path, "replace", input?.text ?? "", value); }} /> : null}
        {format === "json" ? <textarea aria-label={`${label}的替换内容`} aria-invalid={Boolean(input?.invalid)} autoComplete="off" spellCheck={false}
          className={textareaClass} value={input?.text ?? ""} onChange={event => owner.editProtected(editor.identity, path, "replace", event.target.value, format)} />
          : <SettingsSecretInput ariaLabel={`${label}的替换内容`} value={input?.text ?? ""} onChange={value => owner.editProtected(editor.identity, path, "replace", value, format)} />}
      </> : null}
      {input?.invalid ? <span role="alert" className="text-caption text-danger-text">{input.invalid}</span> : null}
    </div>
  </SettingsField>;
}
