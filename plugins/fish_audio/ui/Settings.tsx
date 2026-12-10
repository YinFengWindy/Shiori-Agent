import { useState } from "react";
import { compactGhostButtonClass, CredentialInput, Select, SettingsField, SettingsGroup, settingsGroupStackClass, settingsInputClass, usePrivateAutosave, type PluginSettingsSectionComponentProps } from "@yinfengwindy/shiori-sdk";
import { rpcMethods } from "../rpcMethods.generated";
import type { FishSettings } from "../shared/contracts";
import { TranscriptionTest } from "./TranscriptionTest";

type SettingsDraft = FishSettings & { keyEdited?: true };
const models = [{ value: "s2.1-pro-free", label: "S2.1 Pro Free（免费 TTS）" }, { value: "s2.1-pro", label: "S2.1 Pro（付费）" }, { value: "s2-pro", label: "S2 Pro（付费）" }];

function isValidKey(normalized: string) {
  return normalized.length <= 4096 && !/[^ -~]/.test(normalized);
}

/** Global cloud credentials and models only; voices are edited on each role's card. */
export function FishSettingsPage({ client, host }: PluginSettingsSectionComponentProps) {
  const [keyText, setKeyText] = useState<string | null>(null);
  const state = usePrivateAutosave<SettingsDraft>(client, "settings", {
    load: () => client.call<FishSettings>(rpcMethods["settings.edit"]),
    save: async ({ tts_model, api_key, keyEdited }) => {
      await client.call(rpcMethods["settings.set"], { tts_model,
        ...(keyEdited ? { api_key, clear_api_key: !api_key } : {}),
      });
      return { tts_model, api_key };
    },
  });
  const draft = state.draft;
  const invalidKey = keyText !== null && !isValidKey(keyText.trim());
  function editKey(text: string) {
    setKeyText(text);
    const normalized = text.trim();
    if (isValidKey(normalized) && normalized !== draft?.api_key) {
      state.update(current => ({ ...current, api_key: normalized, keyEdited: true }));
    }
  }
  return <div className={settingsGroupStackClass}>
    <host.ui.SettingsSavedStatus phase={state.savePhase} />
    {state.loadError ? <host.ui.InlineError message={state.loadError} actions={<button type="button" className={compactGhostButtonClass} onClick={state.reload}>重新加载</button>} /> : null}
    {state.saveError ? <host.ui.InlineError message={state.saveError} actions={<button type="button" className={compactGhostButtonClass} onClick={state.retry}>重试</button>} /> : null}
    {draft ? <SettingsGroup title="Fish Audio">
      <SettingsField label="API Key">
        <div className="grid gap-2" onBlur={event => {
          if (event.currentTarget.contains(event.relatedTarget) || keyText === null || invalidKey) return;
          setKeyText(null);
          state.commit();
        }}>
          <CredentialInput aria-label="Fish Audio API Key" value={keyText ?? draft.api_key} maxLength={4096}
            aria-invalid={invalidKey || undefined} onChange={event => editKey(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }} />
          {invalidKey ? <host.ui.InlineError message="API Key 仅支持可打印 ASCII 字符，最多 4096 个" /> : null}
        </div>
      </SettingsField>
      <SettingsField label="语音合成模型">
        <Select aria-label="Fish Audio TTS 模型" className={settingsInputClass} value={draft.tts_model} options={models} onValueChange={(model) => {
          if (model === "s2.1-pro-free" || model === "s2.1-pro" || model === "s2-pro") state.commit((current) => ({ ...current, tts_model: model }));
        }} />
      </SettingsField>
      <SettingsField label="语音识别模型"><span className="text-body-sm text-ink-secondary">transcribe-1-pro（付费）</span></SettingsField>
    </SettingsGroup> : null}
    <TranscriptionTest client={client} host={host} />
  </div>;
}
