import React from "react";
import { useState } from "react";
import { Select, SettingsField, settingsInputClass } from "@yinfengwindy/shiori-sdk";
import type { ModelRegistrationFormData } from "./settingsPageTypes";
import { modelEffortOptions } from "../shared/modelEffortLabels";
import type { ModelConnectionTestOutcome } from "./modelConnectionTest";
import { SettingsSecretInput } from "./SettingsFieldPrimitives";
import { ModelConnectionTestAction } from "./ModelConnectionTestAction";
import { modelCapacityErrors } from "./settingsValidation";
import { ClientNotice } from "../feedback/ClientNotice";
import { applyProviderPreset, customProviderPresetId, findProviderPreset, modelProviderOptions } from "./modelProviderPresets";
import { useSettingsController } from "./SettingsContext";

function optionalTokenCount(value: string) {
  return value === "" ? null : Number(value);
}

/**
 * Model registration fields shared by the catalog and first-run setup.
 * `compact` stacks every label over its control with tighter rows, for the
 * guide's floating card; `onConnectionTested` observes each finished probe.
 */
export function ModelRegistrationFields({ registration, onChange, compact = false, onConnectionTested }: {
  registration: ModelRegistrationFormData;
  onChange: (mutate: (registration: ModelRegistrationFormData) => ModelRegistrationFormData) => void;
  compact?: boolean;
  onConnectionTested?: (result: ModelConnectionTestOutcome) => void;
}) {
  const settings = useSettingsController();
  const existing = Boolean(settings.snapshot?.models.some(model => model.id === registration.id));
  const capacityErrors = modelCapacityErrors(registration);
  const fieldLayout = { layout: compact ? "stack" : "side", dense: compact } as const;
  const inputClass = settingsInputClass;
  // 「自定义」 chosen explicitly stays selected even while the values still equal a preset.
  const [customFor, setCustomFor] = useState<string | null>(null);
  const preset = customFor === registration.id ? undefined : findProviderPreset(registration);
  const choosePreset = (value: string) => {
    if (value === customProviderPresetId) {
      setCustomFor(registration.id);
      return;
    }
    setCustomFor(null);
    onChange((current) => applyProviderPreset(current, value));
  };
  return (
    <div className="grid">
      <SettingsField {...fieldLayout} label="服务商">
        <Select aria-label="服务商" className={inputClass} value={preset?.id ?? customProviderPresetId} onValueChange={choosePreset} options={modelProviderOptions} />
      </SettingsField>
      {preset ? null : (
        <SettingsField {...fieldLayout} label="服务商标识">
          <input aria-label="服务商标识" className={inputClass} placeholder="openai" value={registration.provider} onChange={(event) => onChange((current) => ({ ...current, provider: event.target.value }))} />
        </SettingsField>
      )}
      <SettingsField {...fieldLayout} label="Base URL">
        <input aria-label="Base URL" className={inputClass} placeholder="https://example.com/v1" value={registration.base_url} onChange={(event) => onChange((current) => ({ ...current, base_url: event.target.value }))} />
      </SettingsField>
      <SettingsField {...fieldLayout} label="API Key">
        <div className="grid gap-2">
          <Select aria-label="密钥处理" className={inputClass} value={registration.credentialEdit.action}
            options={[...(existing ? [{ value: "keep", label: "保留现有密钥" }] : []), { value: "replace", label: "填写新密钥" }, { value: "clear", label: "不使用密钥" }]}
            onValueChange={action => {
              if (action === "keep" || action === "clear") onChange(current => ({ ...current, credentialEdit: { action } }));
              else if (action === "replace") onChange(current => ({ ...current, credentialEdit: { action, value: "" } }));
            }} />
          {registration.credentialEdit.action === "replace" ? <SettingsSecretInput ariaLabel="API Key" value={registration.credentialEdit.value}
            onChange={value => onChange(current => ({ ...current, credentialEdit: { action: "replace", value } }))} /> : null}
          {existing ? <span className="text-caption text-ink-muted">{registration.credential.kind === "empty" ? "未设置密钥"
            : registration.credential.kind === "reference" ? registration.credential.available ? "已配置环境变量" : "环境变量不可用" : "已配置密钥"}</span> : null}
        </div>
      </SettingsField>
      <SettingsField {...fieldLayout} label="模型">
        <input aria-label="模型" className={inputClass} placeholder={preset?.modelHint} value={registration.model} onChange={(event) => onChange((current) => ({ ...current, model: event.target.value }))} />
      </SettingsField>
      <SettingsField {...fieldLayout} label="上下文窗口（token）">
        <div className="grid gap-2">
          <input aria-label="上下文窗口" className={inputClass} type="number" min="1" step="1" required placeholder="需补填" value={registration.model_context_window ?? ""} onChange={(event) => onChange((current) => ({ ...current, model_context_window: optionalTokenCount(event.target.value) }))} />
          {capacityErrors.model_context_window ? <ClientNotice tone="error" message={capacityErrors.model_context_window} /> : null}
        </div>
      </SettingsField>
      <SettingsField {...fieldLayout} label="自动压缩阈值（token）">
        <div className="grid gap-2">
          <input aria-label="自动压缩阈值" className={inputClass} type="number" min="1" step="1" placeholder="可选" value={registration.model_auto_compact_token_limit ?? ""} onChange={(event) => onChange((current) => ({ ...current, model_auto_compact_token_limit: optionalTokenCount(event.target.value) }))} />
          {capacityErrors.model_auto_compact_token_limit ? <ClientNotice tone="error" message={capacityErrors.model_auto_compact_token_limit} /> : null}
        </div>
      </SettingsField>
      <SettingsField {...fieldLayout} label="思考强度">
        <Select aria-label="思考强度" className={inputClass} value={registration.effort} onValueChange={(value) => onChange((current) => ({ ...current, effort: value as ModelRegistrationFormData["effort"] }))} options={modelEffortOptions} />
      </SettingsField>
      <SettingsField {...fieldLayout} label="连接">
        <ModelConnectionTestAction registration={registration} onTested={onConnectionTested} />
      </SettingsField>
    </div>
  );
}
