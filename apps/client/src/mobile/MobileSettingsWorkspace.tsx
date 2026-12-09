import React from "react";
import { ArrowLeft, Brain, Devices, GearSix, Info, PaintBrush, PuzzlePiece, SignIn, UserCircle } from "@phosphor-icons/react";
import { hasAndroidHost } from "../android/nativeBridge";
import type { WebSettingsSection } from "../web/webHistory";
import { MobileButton, MobileChibi, MobileRow } from "./MobileUI";

const sections = {
  models: { label: "模型与服务", icon: <Brain /> },
  advanced: { label: "高级设置", icon: <GearSix /> },
  appearance: { label: "外观与显示", icon: <PaintBrush /> },
  identities: { label: "我的身份", icon: <UserCircle /> },
  access: { label: "连接与设备", icon: <Devices /> },
  plugins: { label: "插件管理", icon: <PuzzlePiece /> },
  about: { label: "关于 Shiori", icon: <Info /> },
} satisfies Record<WebSettingsSection, { label: string; icon: React.ReactNode }>;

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
    <header className="mobile-role-header"><h1>设置</h1><MobileChibi name="settings" size={34} /></header>
    <div className="mobile-settings-index">
      {hasAndroidHost() && <div className="mobile-settings-login">
        <MobileRow icon={<SignIn />} label="登录与切换实例" detail={location.host} onClick={onOpenConnection} />
      </div>}
      {groups.map(group => <section key={group.title} className="mobile-settings-group" aria-label={group.title}>
        <h2>{group.title}</h2>
        <div className="mobile-settings-rows">{group.items.map(id =>
          <MobileRow key={id} {...sections[id]} onClick={() => onSection(id)} />
        )}</div>
      </section>)}
    </div>
  </section>;
}

/** The toolbar traverses the same guarded history entry as Android system Back. */
export function MobileSettingsHeader({ section, pluginConfig, onBack }: {
  section: WebSettingsSection;
  pluginConfig?: string;
  onBack(): void;
}) {
  return <header className="mobile-role-header mobile-settings-header">
    <MobileButton variant="paper" size="icon" aria-label={pluginConfig ? "返回插件列表" : "返回"} onClick={onBack}><ArrowLeft /></MobileButton>
    <h1>{pluginConfig ?? sections[section].label}</h1>
  </header>;
}
