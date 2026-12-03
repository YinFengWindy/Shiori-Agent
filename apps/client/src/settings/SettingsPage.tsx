import React, { type ReactNode } from "react";
import { ClientNotice } from "../feedback/ClientNotice";
import { SettingsControllerProvider } from "./SettingsContext";
import type { SettingsPageController } from "./useSettingsPageController";
import { ModelsSettingsSection } from "./ModelsSettingsSection";
import { AdvancedSettingsSection } from "./AdvancedSettingsSection";
import { AppearanceSettingsSection } from "./AppearanceSettingsSection";
import { SettingsPageLayout } from "./SettingsPageLayout";
import { SettingsSaveFeedback } from "./SettingsSaveFeedback";
import { SettingsSavedIndicator } from "./SettingsSavedIndicator";
import { SettingsStatus } from "./SettingsStatusSlot";

/** Full shared host settings; Windows supplies its registered extra sections outside this core. */
export function SettingsPage({ controller, section, header, presentation = { mascot: false, backdropMotion: false } }: {
  controller: SettingsPageController;
  section: "models" | "advanced" | "appearance";
  header?: ReactNode;
  presentation?: { mascot: boolean; backdropMotion: boolean };
}) {
  return <SettingsControllerProvider controller={controller}>
    <SettingsPageLayout feedback={<SettingsSaveFeedback phase={controller.savePhase} message={controller.statusMessage}
      onRetry={controller.retrySave} onReload={() => { void controller.reloadSettings(); }} />}>
      {header}
      <SettingsStatus><SettingsSavedIndicator phase={controller.savePhase} /></SettingsStatus>
      {controller.loadError ? <ClientNotice tone="error" message={controller.loadError} action={{ label: "重新加载", busy: controller.loading, run: async () => { await controller.load(); } }} /> : null}
      {!controller.draft ? <p role="status">正在加载设置…</p> : <>
        {section === "models" ? <ModelsSettingsSection /> : section === "advanced"
          ? <AdvancedSettingsSection draft={controller.draft} subsectionId="general" updateDraft={controller.updateDraft} />
          : <AppearanceSettingsSection draft={controller.draft} updateDraft={controller.updateDraft} presentation={presentation} />}
      </>}
    </SettingsPageLayout>
  </SettingsControllerProvider>;
}
