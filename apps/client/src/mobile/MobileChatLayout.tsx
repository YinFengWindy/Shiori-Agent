import React, { type ReactNode } from "react";
import { ArrowLeft, DotsThree } from "@phosphor-icons/react";
import type { ClientRole } from "../api/responses.generated";
import { MobileAvatar, MobileButton } from "./MobileUI";

/** Change only the phone header and frame; the shared ChatSurface owns every turn. */
export function MobileChatLayout({ enabled, role, sending, mood, onBack, onDetails, onMenu, children, webToolbar }: {
  enabled: boolean; role: ClientRole; sending: boolean; mood: string;
  onBack(): void; onDetails(): void; onMenu(): void; children: ReactNode; webToolbar: ReactNode;
}) {
  if (!enabled) return <>{webToolbar}{children}</>;
  return <section className="mobile-chat-layout">
    <header className="mobile-chat-header">
      <MobileButton variant="paper" size="icon" aria-label="返回聊天列表" onClick={onBack}><ArrowLeft /></MobileButton>
      <button type="button" className="mobile-chat-role-link" onClick={onDetails} aria-label={`查看角色 ${role.name} 详情`}>
        <MobileAvatar src={role.avatar_resource?.url ?? undefined} alt={role.name} fallback={role.name.slice(0, 1)} size="sm" />
        <span><strong>{role.name}</strong>{sending || mood ? <small role={sending ? "status" : undefined}>{sending ? "正在输入…" : mood}</small> : null}</span>
      </button>
      <MobileButton variant="paper" size="icon" aria-label="打开聊天菜单" onClick={onMenu}><DotsThree /></MobileButton>
    </header>
    <div className="mobile-chat-content">{children}</div>
  </section>;
}
