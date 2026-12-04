import React, { useState } from "react";
import { Plus, X } from "@phosphor-icons/react";
import { compactGhostButtonClass, cx, Select, SettingsField, SettingsToggleField, settingsInputClass, textareaClass } from "@yinfengwindy/shiori-sdk";
import { settingsIconButtonClass } from "../settings/SettingsFieldPrimitives";
import type { PluginConfigController, PluginConfigEditor } from "./pluginConfigController";
import { configPathContains, configPathKey, configValueAt } from "./pluginConfigDraft";
import type { PluginConfigField } from "./jsonSchemaForm";
import { PluginProtectedField } from "./PluginProtectedField";

function NewProtectedPath({ owner, editor, field }: { owner: PluginConfigController; editor: PluginConfigEditor; field: PluginConfigField }) {
  const [text, setText] = useState(""), [error, setError] = useState("");
  function add() {
    try {
      const path: unknown = JSON.parse(text);
      if (!Array.isArray(path) || !path.length || path.some(part => typeof part !== "string" && !(typeof part === "number" && Number.isSafeInteger(part) && part >= 0))) throw new Error();
      const segments = path.filter((part): part is string | number => typeof part === "string" || typeof part === "number");
      owner.editProtected(editor.identity, [field.key, ...segments], "replace");
      setText(""); setError("");
    } catch { setError("请输入相对路径数组，例如 [0, \"token\"]"); }
  }
  return <div className="grid gap-2">
    <div className="flex gap-2">
      <input aria-label={`${field.label}新增受保护字段路径`} className={cx(settingsInputClass, "min-w-0 flex-1")} value={text}
        placeholder='[0, "token"]' onChange={event => setText(event.target.value)} />
      <button type="button" className={compactGhostButtonClass} disabled={!text.trim()} onClick={add}>添加受保护字段</button>
    </div>
    {error ? <span role="alert" className="text-caption text-danger-text">{error}</span> : null}
  </div>;
}

/** Controlled fields keep incomplete input in the root editor, including array items. */
export function PluginConfigFieldRow({ owner, editor, field }: { owner: PluginConfigController; editor: PluginConfigEditor; field: PluginConfigField }) {
  const path = [field.key], key = configPathKey(path), input = editor.draft.ordinary[key];
  const protectedField = editor.snapshot?.protected_fields.find(item => configPathKey(item.path) === key);
  if (protectedField) return <PluginProtectedField owner={owner} editor={editor} path={path} metadata={protectedField}
    label={field.label} hint={field.hint} json={field.kind === "json" || field.kind === "stringList"} />;
  const value = input ? input.value : configValueAt(editor.snapshot?.values, path);
  const onChange = (next: unknown) => owner.updateValue(editor.identity, path, next);
  const nested = new Map((editor.snapshot?.protected_fields ?? []).filter(item => configPathContains(path, item.path))
    .map(item => [configPathKey(item.path), { path: item.path, metadata: item }]));
  const newPaths = Object.values(editor.draft.protected).filter(item => configPathContains(path, item.path) && !nested.has(configPathKey(item.path)));
  let control: React.ReactNode;
  switch (field.kind) {
    case "boolean":
      control = <SettingsToggleField label={field.label} hint={field.hint} checked={Boolean(value)} onChange={onChange} />;
      break;
    case "enum":
      control = <Select aria-label={field.label} className={settingsInputClass} value={typeof value === "string" ? value : ""}
        options={(field.options ?? []).map(option => ({ value: option, label: option }))} onValueChange={onChange} />;
      break;
    case "integer": case "number":
      control = <div className="relative flex items-center">
        <input aria-label={field.label} aria-invalid={Boolean(input?.invalid)} inputMode="decimal"
          className={cx(settingsInputClass, "tabular-nums", field.unit && "pr-14")}
          title={field.min !== undefined || field.max !== undefined ? `${field.min ?? "…"} – ${field.max ?? "…"}` : undefined}
          value={input?.text ?? (value === undefined ? "" : String(value))}
          onChange={event => owner.updateText(editor.identity, path, event.target.value, "number")} />
        {field.unit ? <span className="pointer-events-none absolute right-3 text-caption text-ink-muted">{field.unit}</span> : null}
      </div>;
      break;
    case "stringList": {
      const items = Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
      control = <div className="grid gap-2" role="group" aria-label={field.label}>
        {items.map((item, index) => <div key={index} className="flex gap-2">
          <input aria-label={`${field.label} ${index + 1}`} className={cx(settingsInputClass, "min-w-0 flex-1")} value={item}
            onChange={event => onChange(items.map((current, position) => position === index ? event.target.value : current))} />
          <button type="button" className={settingsIconButtonClass} aria-label={`移除${field.label} ${index + 1}`} onClick={() => onChange(items.filter((_, position) => position !== index))}>
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>)}
        <button type="button" className={compactGhostButtonClass} onClick={() => onChange([...items, ""])}>
          <Plus aria-hidden="true" className="h-4 w-4" />添加
        </button>
      </div>;
      break;
    }
    case "json":
      control = <div className="grid gap-3">
        <textarea aria-label={field.label} aria-invalid={Boolean(input?.invalid)} className={cx(textareaClass, "font-mono text-body-sm")}
          value={input?.text ?? JSON.stringify(value ?? null, null, 2)} onChange={event => owner.updateText(editor.identity, path, event.target.value, "json")} />
        {[...nested.values(), ...newPaths.map(item => ({ path: item.path, metadata: undefined }))].map(item => <PluginProtectedField
          key={configPathKey(item.path)} owner={owner} editor={editor} path={item.path} metadata={item.metadata}
          label={`${field.label} ${configPathKey(item.path.slice(1))}`} json={Boolean(item.metadata?.opaque)} />)}
        <NewProtectedPath owner={owner} editor={editor} field={field} />
      </div>;
      break;
    default:
      control = <input aria-label={field.label} className={settingsInputClass} value={typeof value === "string" ? value : ""}
        onChange={event => onChange(event.target.value)} />;
  }
  return <div className="grid gap-2">
    {field.kind === "boolean" ? control : <SettingsField label={field.label} hint={field.hint} layout={field.kind === "json" ? "stack" : undefined}>{control}</SettingsField>}
    {input?.invalid ? <span role="alert" className="text-caption text-danger-text">{input.invalid}</span> : null}
    {input?.mode === "unset" ? <span className="text-caption text-ink-muted">保存时移除此项覆盖</span> : null}
    {!field.required ? <button type="button" className={cx(compactGhostButtonClass, "justify-self-start")} onClick={() => owner.unset(editor.identity, path)}>移除此项覆盖</button> : null}
  </div>;
}
