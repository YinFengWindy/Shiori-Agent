import React from "react";
import { useAndroidVersion } from "../android/useAndroidVersion";
import { AndroidUpdateCard } from "../android/AndroidUpdateCard";
import { hasAndroidHost } from "../android/nativeBridge";
import { ArrowLeft } from "@phosphor-icons/react";
import { iconButtonClass } from "@yinfengwindy/shiori-sdk";
import { SettingsPage } from "../settings/SettingsPage";
import type { SettingsPageController } from "../settings/useSettingsPageController";
import { IdentityPage } from "../identities/IdentityPage";
import { SettingsPageLayout } from "../settings/SettingsPageLayout";
import { RemoteAccessPage } from "../access/RemoteAccessPage";
import type { RemoteAccessController } from "../access/remoteAccessController";
import type { WebSettingsSection } from "./webHistory";
import { AboutSettingsPage } from "../about/AboutSettingsPage";
import type { InstanceController } from "../instance/instanceController";
import type { DiagnosticsController } from "../diagnostics/diagnosticsController";
import type { ClientPluginCatalogEntry } from "../api/responses.generated";
import { PluginManagementPage } from "../plugins/PluginManagementPage";
import { PluginSchemaSettingsSection } from "../plugins/PluginSchemaSettingsSection";
import type { PluginCatalogController } from "../plugins/pluginCatalogController";
import type { PluginPackageController } from "../plugins/pluginPackageController";
import type { PluginConfigController, PluginConfigTarget } from "../plugins/pluginConfigController";
import type { PluginTrustController } from "../plugins/pluginTrustController";
import { usePluginConfigState } from "../plugins/usePluginConfig";
import { ClientNotice } from "../feedback/ClientNotice";
import { isMobileClient } from "../mobile/MobileUI";
import { MobileSettingsHeader, MobileSettingsWorkspace } from "../mobile/MobileSettingsWorkspace";

/** Browser navigation surrounds the same complete settings sections as Windows. */
export function WebSettingsWorkspace({ controller, access, instance, diagnostics, catalog, packages, config, trust, configTarget, selectedEntryRef, onSelectEntry, onOpenConfig, section, onSection, onBack, mobileHome, onHome, onOpenConnection }: {
  controller: SettingsPageController;
  access: RemoteAccessController;
  instance: InstanceController;
  diagnostics: DiagnosticsController;
  catalog: PluginCatalogController;
  packages: PluginPackageController;
  config: PluginConfigController;
  trust: PluginTrustController;
  configTarget?: PluginConfigTarget;
  selectedEntryRef: string | null;
  onSelectEntry(entryRef: string | null): void;
  onOpenConfig(entry: ClientPluginCatalogEntry): void;
  section: WebSettingsSection;
  onSection(section: WebSettingsSection): void;
  onBack(): void;
  /** Android's settings index is a serialized route, not local component state. */
  mobileHome?: boolean;
  onHome?(): void;
  onOpenConnection(): void;
}) {
  const configState = usePluginConfigState(config);
  const androidVersion = useAndroidVersion();
  const mobile = isMobileClient();
  if (mobile && mobileHome) return <MobileSettingsWorkspace onSection={onSection} onOpenConnection={onOpenConnection} />;
  const header = mobile ? <MobileSettingsHeader section={section} onBack={onHome ?? onBack} /> : (
    <nav className="flex flex-wrap items-center gap-2" aria-label="设置分类">
      <button type="button" className={iconButtonClass} aria-label="返回" onClick={onBack}><ArrowLeft /></button>
      {([['models', '模型'], ['advanced', '高级'], ['appearance', '外观'], ['identities', '我的身份'], ['access', '连接与设备'], ['plugins', '插件'], ['about', '关于']] as const).map(([id, label]) =>
        <button key={id} type="button" className={iconButtonClass} aria-pressed={section === id} onClick={() => onSection(id)}>{label}</button>)}
    </nav>
  );
  const content = section === "identities" ? <SettingsPageLayout>{header}<IdentityPage /></SettingsPageLayout>
    : section === "access" ? <SettingsPageLayout>{header}<RemoteAccessPage owner={access} /></SettingsPageLayout>
    : section === "about" ? <SettingsPageLayout>{header}{mobile && hasAndroidHost() ? <AndroidUpdateCard /> : null}<AboutSettingsPage instance={instance} diagnostics={diagnostics} clientVersion={androidVersion} /></SettingsPageLayout>
    : section === "plugins" ? <SettingsPageLayout>{header}<ClientNotice tone="error" message={configState.error} />
      {configTarget ? <PluginSchemaSettingsSection owner={config} target={configTarget} />
        : <PluginManagementPage catalog={catalog} packages={packages} instance={instance} selectedEntryRef={selectedEntryRef}
          onSelectEntry={onSelectEntry} onOpenConfig={onOpenConfig}
          onRequestTrust={(entry, enable) => { if (entry.candidate_ref && entry.trust_ref) trust.open({ candidateRef: entry.candidate_ref, trustRef: entry.trust_ref }, enable); }} />}
    </SettingsPageLayout>
    : <SettingsPage controller={controller} section={section} header={header} />;
  return mobile ? <div className="mobile-settings-feature">{content}</div> : content;
}
