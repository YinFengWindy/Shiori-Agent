import React from "react";
import { useReducedMotion } from "motion/react";
import { updateAppearancePrefs, useAppearancePrefs } from "../shared/useAppearancePrefs";
import { SettingsGroup, SettingsToggleField, settingsGroupStackClass } from "@yinfengwindy/shiori-sdk";
import type { SettingsSectionEditorProps } from "./settingsPageTypes";

/**
 * 设置 › 外观: how the app presents itself. 「实时显示回复」 is a config.toml
 * setting saved through the shared settings draft; 「看板娘」 and 「背景呼吸与
 * 视差」 are renderer-only preferences (see `shared/appearancePrefs.ts`)
 * applied the moment they change. Under the system's reduced motion the
 * ambient motion is off regardless, so its switch is shown off and locked.
 */
export function AppearanceSettingsSection({ draft, updateDraft, presentation = { mascot: true, backdropMotion: true } }: Pick<SettingsSectionEditorProps, "draft" | "updateDraft"> & { presentation?: { mascot: boolean; backdropMotion: boolean } }) {
  const { backdropMotion, mascot } = useAppearancePrefs();
  const reducedMotion = useReducedMotion() ?? false;
  return (
    <div className={settingsGroupStackClass} data-testid="appearance-settings">
      <SettingsGroup title="聊天">
        <SettingsToggleField
          label="实时显示回复"
          checked={draft.streaming_enabled}
          onChange={(checked) => updateDraft((current) => ({ ...current, streaming_enabled: checked }))}
        />
      </SettingsGroup>
      {presentation.mascot ? <SettingsGroup title="界面">
        <SettingsToggleField
          label="看板娘"
          checked={mascot}
          onChange={(checked) => updateAppearancePrefs({ mascot: checked })}
        />
      </SettingsGroup> : null}
      {presentation.backdropMotion ? <SettingsGroup title="动效">
        <SettingsToggleField
          label="背景呼吸与视差"
          hint={reducedMotion ? "系统已开启减弱动态效果" : undefined}
          checked={backdropMotion && !reducedMotion}
          disabled={reducedMotion}
          onChange={(checked) => updateAppearancePrefs({ backdropMotion: checked })}
        />
      </SettingsGroup> : null}
    </div>
  );
}
