import React, { useId, useState } from "react";
import { compactGhostButtonClass, SettingsSectionCard } from "@yinfengwindy/shiori-sdk";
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
    <ClientNotice tone="error" message={editor.error} />
    {editor.loading ? <span role="status">正在加载插件配置…</span> : <button type="button" className={compactGhostButtonClass} onClick={() => { void owner.refresh(target); }}>重新读取</button>}
  </div>;
  const described = describePluginConfigFields(snapshot.schema ?? {}).map(field =>
    snapshot.protected_fields.some(item => item.path[0] === field.key && item.path.length > 1)
      ? { ...field, kind: "json" as const } : field);
  const { primary, advanced: fields } = partitionPluginConfigFields(described);
  const dirty = Boolean(Object.keys(editor.draft.ordinary).length || Object.keys(editor.draft.protected).length);
  const invalid = [...Object.values(editor.draft.ordinary), ...Object.values(editor.draft.protected)].some(input => Boolean(input.invalid));
  const row = (field: ReturnType<typeof describePluginConfigFields>[number]) => <PluginConfigFieldRow key={field.key} owner={owner} editor={editor} field={field} />;
  return <div className="grid gap-5">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={compactPrimaryButtonClass} disabled={!dirty || invalid || editor.pending || editor.unknown || editor.stale || editor.needsReadback || snapshot.status !== "editable"}
        onClick={() => { void owner.save(target); }}>{editor.pending ? "正在保存…" : "保存"}</button>
      <button type="button" className={compactGhostButtonClass} disabled={editor.loading || editor.pending} onClick={() => { void owner.refresh(target); }}>重新读取</button>
      {editor.unknown ? <button type="button" className={compactGhostButtonClass} disabled={editor.pending} onClick={() => { void owner.recover(target); }}>查询原保存结果</button> : null}
      {editor.loading ? <span role="status" className="text-caption text-ink-muted">正在读取…</span> : null}
    </div>
    <ClientNotice tone="error" message={editor.error} />
    <ClientNotice tone="info" message={editor.notice} />
    {editor.needsReadback ? <ClientNotice tone="warning" message="保存已生效，等待重新读取当前配置" /> : null}
    {snapshot.status === "unsupported" ? <ClientNotice tone="warning" message={snapshot.reason || "此配置结构暂不支持安全编辑"} /> : <fieldset disabled={editor.stale} className="m-0 grid min-w-0 gap-7 border-0 p-0">
      {primary.length ? <SettingsSectionCard>{primary.map(row)}</SettingsSectionCard> : null}
      {fields.length ? <section className="grid gap-2.5">
        <SettingsDisclosureToggle open={advanced} controls={advancedId} onToggle={() => setAdvanced(current => !current)}>高级</SettingsDisclosureToggle>
        <SettingsDisclosure open={advanced} id={advancedId}><SettingsSectionCard>{fields.map(row)}</SettingsSectionCard></SettingsDisclosure>
      </section> : null}
    </fieldset>}
  </div>;
}
