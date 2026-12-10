import React, { useId, useState } from "react";
import { SettingsSectionCard } from "@yinfengwindy/shiori-sdk";
import { ClientNotice } from "../feedback/ClientNotice";
import { SettingsDisclosure, SettingsDisclosureToggle } from "../settings/SettingsDisclosure";
import type { PluginConfigController, PluginConfigTarget } from "./pluginConfigController";
import { usePluginConfigState } from "./usePluginConfig";
import { describePluginConfigFields, partitionPluginConfigFields } from "./jsonSchemaForm";
import { PluginConfigFieldRow } from "./PluginConfigFieldRow";
import { compactPrimaryButtonClass } from "../shared/styles";

/** Portable generic editor; both shells supply the same root owner and exact history target. */
export function PluginSchemaSettingsSection({ owner, target }: { owner: PluginConfigController; target: PluginConfigTarget }) {
  usePluginConfigState(owner);
  const [advanced, setAdvanced] = useState(false), advancedId = useId();
  const editor = owner.editorFor(target), snapshot = editor?.snapshot;
  if (!editor) return <ClientNotice tone="warning" message="原配置编辑目标已关闭" />;
  if (!snapshot) return <div className="grid gap-3">
    <ClientNotice tone="error" message={editor.error} action={editor.stale ? undefined : {
      label: "重试读取", busy: editor.loading, run: () => { void owner.refresh(target); },
    }} />
    {editor.loading ? <span role="status">正在加载插件配置…</span> : null}
  </div>;
  const described = describePluginConfigFields(snapshot.schema ?? {}).map(field =>
    snapshot.protected_fields.some(item => item.path[0] === field.key && item.path.length > 1)
      ? { ...field, kind: "json" as const } : field);
  const { primary, advanced: fields } = partitionPluginConfigFields(described);
  const protectedEdits = Object.values(editor.draft.protected);
  const edits = [...Object.values(editor.draft.ordinary), ...protectedEdits];
  const invalid = edits.some(input => Boolean(input.invalid));
  const status = editor.pending ? "正在保存…" : edits.length ? "" : editor.notice;
  const row = (field: ReturnType<typeof describePluginConfigFields>[number]) => <PluginConfigFieldRow key={field.key} owner={owner} editor={editor} field={field} />;
  return <div className="grid gap-5">
    {editor.unknown ? <ClientNotice tone="warning" message={editor.error || "配置保存结果待确认"}
      action={{ label: "查询保存结果", busy: editor.pending, run: () => { void owner.recover(target); } }} />
      : <ClientNotice tone="error" message={editor.error} action={editor.stale ? undefined : {
        label: "重试读取", busy: editor.loading || editor.pending, run: () => { void owner.refresh(target); },
      }} />}
    {status ? <span role="status" className="text-caption text-ink-muted">{status}</span> : null}
    {snapshot.status === "unsupported" ? <ClientNotice tone="warning" message={snapshot.reason || "此配置结构暂不支持安全编辑"} /> : <fieldset disabled={editor.stale} className="m-0 grid min-w-0 gap-7 border-0 p-0">
      {primary.length ? <SettingsSectionCard>{primary.map(row)}</SettingsSectionCard> : null}
      {fields.length ? <section className="grid gap-2.5">
        <SettingsDisclosureToggle open={advanced} controls={advancedId} onToggle={() => setAdvanced(current => !current)}>高级</SettingsDisclosureToggle>
        <SettingsDisclosure open={advanced} id={advancedId}><SettingsSectionCard>{fields.map(row)}</SettingsSectionCard></SettingsDisclosure>
      </section> : null}
    </fieldset>}
    {(protectedEdits.length > 0 || editor.saveFailed) && !editor.stale && !editor.unknown && !editor.needsReadback && snapshot.status === "editable" ?
      <button type="button" className={compactPrimaryButtonClass} disabled={invalid || editor.pending || editor.loading}
        onClick={() => { void owner.save(target); }}>{protectedEdits.length ? "确认受保护字段更改" : "重试保存"}</button> : null}
  </div>;
}
