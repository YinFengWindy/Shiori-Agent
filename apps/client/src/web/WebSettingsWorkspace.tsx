import React, { type ComponentProps } from "react";
import { ArrowLeft } from "@phosphor-icons/react";
import { iconButtonClass } from "@yinfengwindy/shiori-sdk";
import { SettingsPage } from "../settings/SettingsPage";
import type { SettingsPageController } from "../settings/useSettingsPageController";
import { IdentityPage } from "../identities/IdentityPage";
import { SettingsPageLayout } from "../settings/SettingsPageLayout";

type WebSettingsSection = ComponentProps<typeof SettingsPage>["section"] | "identities";

/** Browser navigation surrounds the same complete settings sections as Windows. */
export function WebSettingsWorkspace({ controller, section, onSection, onBack }: {
  controller: SettingsPageController;
  section: WebSettingsSection;
  onSection(section: WebSettingsSection): void;
  onBack(): void;
}) {
  const header = (
    <nav className="flex flex-wrap items-center gap-2" aria-label="设置分类">
      <button type="button" className={iconButtonClass} aria-label="返回" onClick={onBack}><ArrowLeft /></button>
      {([['models', '模型'], ['advanced', '高级'], ['appearance', '外观'], ['identities', '我的身份']] as const).map(([id, label]) =>
        <button key={id} type="button" className={iconButtonClass} aria-pressed={section === id} onClick={() => onSection(id)}>{label}</button>)}
    </nav>
  );
  return section === "identities" ? <SettingsPageLayout>{header}<IdentityPage /></SettingsPageLayout>
    : <SettingsPage controller={controller} section={section} header={header} />;
}
