import React, { type ReactNode } from "react";
import { ChatCircleDots, GearSix, MagnifyingGlass, Users } from "@phosphor-icons/react";
import type { ClientRole } from "../api/responses.generated";
import { RoleList } from "../roles/RoleList";
import type { useWebNavigation } from "../web/useWebNavigation";
import { webRoleListView, type WebViewState } from "../web/webHistory";
import { MobileAvatar, MobileButton, MobileChibi } from "./MobileUI";

/** Mobile shell presentation consumes the existing web route and session owners. */
export function MobileWorkspace({ enabled, view, routes, roles, unreadCounts, ready, connecting, children }: {
  enabled: boolean;
  view: WebViewState;
  routes: ReturnType<typeof useWebNavigation>;
  roles: ClientRole[];
  unreadCounts: Record<string, number>;
  ready: boolean;
  connecting: boolean;
  children: ReactNode;
}) {
  if (!enabled) return <>{children}</>;
  const chats = view.kind === "roles-list" && view.mobilePage === "chats";
  const showNavigation = view.kind === "roles-list" || view.kind === "settings" && view.mobilePage === "settings-home";
  return <div className="mobile-workspace">
    {chats ? <section className="mobile-chat-home">
      <header className="mobile-chat-home-header">
        <h1>聊天</h1>
        <MobileButton variant="paper" size="icon" aria-label="搜索角色或消息" onClick={() => routes.openTool("search")}><MagnifyingGlass /></MobileButton>
      </header>
      <div className="mobile-chat-list-scroll">
        <button className="mobile-chat-search-entry" type="button" onClick={() => routes.openTool("search")}><MagnifyingGlass size={18} /><span>搜索角色或消息</span></button>
        <div className="mobile-chat-connection" role="status"><span data-ready={ready} />{ready ? "已连接" : connecting ? "正在连接…" : "连接已断开"}</div>
        <div className="mobile-chat-list">
          <RoleList roles={roles} activeRoleId="" unreadCounts={unreadCounts} bridgeReady={ready} now={new Date()}
            onOpenRole={id => { void routes.openRole(id); }}
            renderAvatar={item => <MobileAvatar src={roles.find(role => role.id === item.id)?.avatar_resource?.url ?? undefined} alt={item.name} fallback={item.name.slice(0, 1)} size="md" />} />
        </div>
        {!roles.length && ready ? <div className="mobile-chat-empty"><MobileChibi name="chat" size={54} /><p>还没有角色</p><MobileButton variant="paper" onClick={routes.backToRoles}>添加角色</MobileButton></div> : null}
      </div>
    </section> : <div className="mobile-workspace-content">{children}</div>}
    {showNavigation ? <nav className="mobile-bottom-navigation" aria-label="主要导航">
      <button type="button" aria-current={chats ? "page" : undefined} onClick={() => { void routes.openView({ ...webRoleListView(), mobilePage: "chats" }); }}><span className="mobile-bottom-navigation-icon">{chats ? <MobileChibi name="chat" size={30} /> : <ChatCircleDots />}</span><span>聊天</span></button>
      <button type="button" aria-current={view.kind === "roles-list" && !chats ? "page" : undefined} onClick={routes.backToRoles}><span className="mobile-bottom-navigation-icon">{view.kind === "roles-list" && !chats ? <MobileChibi name="roles" size={30} /> : <Users />}</span><span>角色</span></button>
      <button type="button" aria-current={view.kind === "settings" ? "page" : undefined} onClick={() => { void routes.openView({ ...webRoleListView(), kind: "settings", mobilePage: "settings-home" }); }}><span className="mobile-bottom-navigation-icon">{view.kind === "settings" ? <MobileChibi name="settings" size={30} /> : <GearSix />}</span><span>设置</span></button>
    </nav> : null}
  </div>;
}
