import React from "react";
import { ArrowLeft, Brain, GearSix, Info, Link, PaintBrush, PuzzlePiece, UserCircle } from "@phosphor-icons/react";
import type { WebSettingsSection } from "../web/webHistory";
import { MobileButton, MobileChibi, MobileRow } from "./MobileUI";
import { androidRequest, hasAndroidHost } from "../android/nativeBridge";
import { useClientHost } from "../platform/ClientHost";

const sections = [
  { id: "models", label: "模型与服务", icon: <Brain /> },
  { id: "advanced", label: "高级设置", icon: <GearSix /> },
  { id: "appearance", label: "外观与显示", icon: <PaintBrush /> },
  { id: "identities", label: "我的身份", icon: <UserCircle /> },
  { id: "access", label: "连接与设备", icon: <Link /> },
  { id: "plugins", label: "插件管理", icon: <PuzzlePiece /> },
  { id: "about", label: "关于 Shiori", icon: <Info /> },
] satisfies { id: WebSettingsSection; label: string; icon: React.ReactNode }[];

/** Android's settings index only navigates; every section keeps its existing shared owner. */
export function MobileSettingsWorkspace({ onSection }: { onSection(section: WebSettingsSection): void }) {
  const host = useClientHost();
  return <section className="mobile-settings-home mobile-role-scroll">
    <header className="mobile-role-header"><h1>设置</h1><MobileChibi name="settings" size={34} /></header>
    <div className="mobile-settings-index">
      {hasAndroidHost() ? <div className="mobile-settings-group"><h2>当前实例</h2><MobileRow icon={<Link />} label={location.host} detail="切换连接或使用新的配对链接" onClick={() => { void androidRequest("openConnection", {}).catch(error => host.reportError(String(error))); }} /></div> : null}
      <div className="mobile-settings-group"><h2>日常使用</h2>{sections.slice(0, 3).map(section => <MobileRow key={section.id} icon={section.icon} label={section.label} onClick={() => onSection(section.id)} />)}</div>
      <div className="mobile-settings-group"><h2>连接与管理</h2>{sections.slice(3, 6).map(section => <MobileRow key={section.id} icon={section.icon} label={section.label} onClick={() => onSection(section.id)} />)}</div>
      <div className="mobile-settings-group"><MobileRow icon={<Info />} label="关于 Shiori" onClick={() => onSection("about")} /></div>
    </div>
  </section>;
}

/** Page-level back is supplied by the shared history transaction and its leave guard. */
export function MobileSettingsHeader({ section, onBack }: { section: WebSettingsSection; onBack(): void }) {
  return <header className="mobile-role-header mobile-settings-header"><MobileButton variant="paper" size="icon" aria-label="返回设置" onClick={onBack}><ArrowLeft /></MobileButton><h1>{sections.find(item => item.id === section)?.label ?? "设置"}</h1></header>;
}
