import {
  compactGhostButtonClass,
  CredentialInput,
  SettingsField,
  SettingsSectionCard,
  usePrivateAutosave,
  type PluginConfigValues,
  type PluginSettingsSectionComponentProps,
} from "@yinfengwindy/shiori-sdk";

function tokenField(values: PluginConfigValues) {
  return { token: typeof values.token === "string" ? values.token : "" };
}

/** NovelAI 的凭据子页。输入即更新 Token 草稿，失焦或卸载时提交待保存的编辑。 */
export function NovelAiTokenSettings({ client, host }: PluginSettingsSectionComponentProps) {
  const state = usePrivateAutosave(client, "token", {
    load: async () => tokenField(await host.config.get()),
    save: async (patch) => tokenField(await host.config.save(patch)),
  });
  const error = state.loadError || state.saveError;

  return (
    <SettingsSectionCard>
      <SettingsField label={<label htmlFor="novelai-api-token">API Token</label>}>
        {state.draft && (
          <div onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) state.commit();
          }}>
            <CredentialInput
              id="novelai-api-token"
              value={state.draft.token}
              onChange={(event) => {
                const token = event.currentTarget.value;
                state.update(() => ({ token }));
              }}
            />
          </div>
        )}
        {error && <host.ui.InlineError message={error} actions={
          <button type="button" className={compactGhostButtonClass} onClick={state.loadError ? state.reload : state.retry}>重试</button>
        } />}
      </SettingsField>
    </SettingsSectionCard>
  );
}
