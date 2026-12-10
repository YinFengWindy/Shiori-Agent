import { Eye, EyeSlash } from "@phosphor-icons/react";
import {
  compactGhostButtonClass,
  iconButtonClass,
  SettingsField,
  SettingsSectionCard,
  settingsInputClass,
  usePrivateAutosave,
  type PluginConfigValues,
  type PluginSettingsSectionComponentProps,
} from "@yinfengwindy/shiori-sdk";
import { useState } from "react";

function tokenField(values: PluginConfigValues) {
  return { token: typeof values.token === "string" ? values.token : "" };
}

/** NovelAI 的凭据子页。输入即更新 Token 草稿，失焦或卸载时提交待保存的编辑。 */
export function NovelAiTokenSettings({ client, host }: PluginSettingsSectionComponentProps) {
  const [visible, setVisible] = useState(false);
  const state = usePrivateAutosave(client, "token", {
    load: async () => tokenField(await host.config.get()),
    save: async (patch) => tokenField(await host.config.save(patch)),
  });
  const error = state.loadError || state.saveError;
  const toggleLabel = visible ? "隐藏 Token" : "显示 Token";

  return (
    <SettingsSectionCard>
      <SettingsField label={<label htmlFor="novelai-api-token">API Token</label>}>
        {state.draft && (
          <div className="flex items-center gap-2" onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) state.commit();
          }}>
            <input
              id="novelai-api-token"
              type={visible ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              className={settingsInputClass}
              value={state.draft.token}
              onChange={(event) => {
                const token = event.currentTarget.value;
                state.update(() => ({ token }));
              }}
            />
            <button type="button" className={iconButtonClass} aria-label={toggleLabel} title={toggleLabel}
              onClick={() => setVisible((value) => !value)}>
              {visible ? <EyeSlash aria-hidden="true" /> : <Eye aria-hidden="true" />}
            </button>
          </div>
        )}
        {error && <host.ui.InlineError message={error} actions={
          <button type="button" className={compactGhostButtonClass} onClick={state.loadError ? state.reload : state.retry}>重试</button>
        } />}
      </SettingsField>
    </SettingsSectionCard>
  );
}
