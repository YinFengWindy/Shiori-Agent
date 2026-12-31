import React from "react";
import { ArrowLeft } from "@phosphor-icons/react";
import { AndroidCompanionSettings } from "../android/AndroidCompanionSettings";
import { hasAndroidHost } from "../android/nativeBridge";
import type { WebSettingsSection } from "../web/webHistory";
import { MobileButton, MobileChibi, MobileRow } from "./MobileUI";

const sections = {
  models: { label: "模型与服务", art: "thinking" },
  advanced: { label: "高级设置", art: "settings" },
  appearance: { label: "外观与显示", art: "chat" },
  identities: { label: "我的身份", art: "roles" },
  access: { label: "连接与设备", art: "send" },
  plugins: { label: "插件管理", art: "settings" },
  about: { label: "关于 Shiori", art: "roles" },
} satisfies Record<WebSettingsSection, { label: string; art: React.ComponentProps<typeof MobileChibi>["name"] }>;

const groups = [
  { title: "个性化", items: ["identities", "appearance"] },
  { title: "服务与设备", items: ["models", "plugins", "access"] },
  { title: "应用", items: ["advanced", "about"] },
] as const;

/** Android settings routes share the current client's navigation and authorization guards. */
export function MobileSettingsWorkspace({ onSection, onOpenConnection }: {
  onSection(section: WebSettingsSection): void;
  onOpenConnection(): void;
}) {
  return <section className="mobile-settings-home mobile-role-scroll">
    <header className="mobile-role-header"><h1>设置</h1></header>
    <div className="mobile-settings-index">
      {hasAndroidHost() && <>
        <div className="mobile-settings-login">
          <MobileRow icon={<MobileChibi name="confirm" size={42} />} label="账号" detail={location.host} onClick={onOpenConnection} />
        </div>
        <AndroidCompanionSettings />
      </>}
      {groups.map(group => <section key={group.title} className="mobile-settings-group" aria-label={group.title}>
        <h2>{group.title}</h2>
        <div className="mobile-settings-rows">{group.items.map(id =>
          <MobileRow key={id} label={sections[id].label} icon={<MobileChibi name={sections[id].art} size={36} />} onClick={() => onSection(id)} />
        )}</div>
      </section>)}
    </div>
  </section>;
}

/** The toolbar traverses the same guarded history entry as Android system Back. */
export function MobileSettingsHeader({ section, onBack }: {
  section: WebSettingsSection;
  onBack(): void;
}) {
  return <header className="mobile-role-header mobile-settings-header">
    <MobileButton variant="paper" size="icon" aria-label="返回" onClick={onBack}><ArrowLeft /></MobileButton>
    <h1>{sections[section].label}</h1>
  </header>;
}
