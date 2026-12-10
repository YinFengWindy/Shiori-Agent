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
import { useRef, useState } from "react";

function tokenField(values: PluginConfigValues) {
  return { token: typeof values.token === "string" ? values.token : "" };
}

/** NovelAI 的凭据子页。离开编辑区时只提交 Token，由宿主保存并重载插件。 */
export function NovelAiTokenSettings({ client, host }: PluginSettingsSectionComponentProps) {
  const input = useRef<HTMLInputElement>(null);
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
            // 输入框与显隐按钮属于同一编辑区，切换显隐无需触发插件重载。
            if (event.currentTarget.contains(event.relatedTarget) || !input.current) return;
            const token = input.current.value;
            state.commit(() => ({ token }));
          }}>
            <input
              id="novelai-api-token"
              ref={input}
              type={visible ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              className={settingsInputClass}
              defaultValue={state.draft.token}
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
