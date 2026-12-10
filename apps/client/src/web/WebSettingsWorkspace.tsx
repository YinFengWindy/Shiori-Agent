import React, { useId, useState } from "react";
import { AndroidUpdateCard } from "../android/AndroidUpdateCard";
import { ArrowLeft } from "@phosphor-icons/react";
import { iconButtonClass } from "@yinfengwindy/shiori-sdk";
import { SettingsDisclosure, SettingsDisclosureToggle } from "../settings/SettingsDisclosure";
import { SettingsPage } from "../settings/SettingsPage";
import type { SettingsPageController } from "../settings/useSettingsPageController";
import { IdentityPage } from "../identities/IdentityPage";
import { SettingsPageLayout } from "../settings/SettingsPageLayout";
import { RemoteAccessPage } from "../access/RemoteAccessPage";
import type { RemoteAccessController } from "../access/remoteAccessController";
import type { WebSettingsSection } from "./webHistory";
import { HostUpdateCard } from "../about/HostUpdateCard";
import { useInstanceState } from "../instance/useInstance";
import { AboutSettingsPage } from "../about/AboutSettingsPage";
import type { InstanceController } from "../instance/instanceController";
import { PluginManagementPage } from "../plugins/PluginManagementPage";
import type { PluginCatalogController } from "../plugins/pluginCatalogController";
import type { PluginPackageController } from "../plugins/pluginPackageController";
import type { PluginTrustController } from "../plugins/pluginTrustController";
import { isMobileClient } from "../mobile/MobileUI";
import { MobileSettingsHeader, MobileSettingsWorkspace } from "../mobile/MobileSettingsWorkspace";

/** Browser navigation surrounds the same complete settings sections as Windows. */
export function WebSettingsWorkspace({ controller, access, instance, catalog, packages, trust, selectedEntryRef, onSelectEntry, section, onSection, onBack, mobileHome, onOpenConnection }: {
  controller: SettingsPageController;
  access: RemoteAccessController;
  instance: InstanceController;
  catalog: PluginCatalogController;
  packages: PluginPackageController;
  trust: PluginTrustController;
  selectedEntryRef: string | null;
  onSelectEntry(entryRef: string | null): void;
  section: WebSettingsSection;
  onSection(section: WebSettingsSection): void;
  onBack(): void;
  /** Android's settings index is a serialized route, not local component state. */
  mobileHome?: boolean;
  onOpenConnection(): void;
}) {
  const mobile = isMobileClient();
  if (mobile && mobileHome) return <MobileSettingsWorkspace onSection={onSection} onOpenConnection={onOpenConnection} />;
  const header = mobile ? <MobileSettingsHeader section={section} onBack={onBack} /> : (
    <nav className="flex flex-wrap items-center gap-2" aria-label="设置分类">
      <button type="button" className={iconButtonClass} aria-label="返回" onClick={onBack}><ArrowLeft /></button>
      {([['models', '模型'], ['advanced', '高级'], ['appearance', '外观'], ['identities', '我的身份'], ['access', '连接与设备'], ['plugins', '插件'], ['about', '关于']] as const).map(([id, label]) =>
        <button key={id} type="button" className={iconButtonClass} aria-pressed={section === id} onClick={() => onSection(id)}>{label}</button>)}
    </nav>
  );
  const content = section === "identities" ? <SettingsPageLayout>{header}<IdentityPage /></SettingsPageLayout>
    : section === "access" ? <SettingsPageLayout>{header}<RemoteAccessPage owner={access} deviceFirst={mobile} /></SettingsPageLayout>
    : section === "about" ? <SettingsPageLayout>{header}<AboutSettingsPage>
      {mobile ? <MobileAboutUpdates instance={instance} /> : <HostUpdateCard owner={instance} />}
    </AboutSettingsPage></SettingsPageLayout>
    : section === "plugins" ? <SettingsPageLayout>{header}
      <PluginManagementPage catalog={catalog} packages={packages} instance={instance} selectedEntryRef={selectedEntryRef}
        onSelectEntry={onSelectEntry}
        onRequestTrust={(entry, enable) => { if (entry.candidate_ref && entry.trust_ref) trust.open({ candidateRef: entry.candidate_ref, trustRef: entry.trust_ref }, enable); }} />
    </SettingsPageLayout>
    : <SettingsPage controller={controller} section={section} header={header} />;
  return mobile ? <div className="mobile-settings-feature">{content}</div> : content;
}

function MobileAboutUpdates({ instance }: { instance: InstanceController }) {
  const { info } = useInstanceState(instance);
  return <>
    <AndroidUpdateCard />
    {info?.host?.available && <RemoteUpdateDisclosure instance={instance} />}
  </>;
}

function RemoteUpdateDisclosure({ instance }: { instance: InstanceController }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <div className="grid gap-2.5">
    <SettingsDisclosureToggle open={open} controls={id} onToggle={() => setOpen(current => !current)}>
      远程 Windows 应用更新
    </SettingsDisclosureToggle>
    <SettingsDisclosure open={open} id={id}>
      <HostUpdateCard owner={instance} />
    </SettingsDisclosure>
  </div>;
}
