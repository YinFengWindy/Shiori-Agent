import React, { useLayoutEffect, useRef, type ReactNode } from "react";
import { ChatCircleDots, GearSix, MagnifyingGlass, Users } from "@phosphor-icons/react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ClientRole } from "../api/responses.generated";
import { RoleList } from "../roles/RoleList";
import type { useWebNavigation } from "../web/useWebNavigation";
import { webRoleListView, type WebViewState } from "../web/webHistory";
import { MobileAvatar, MobileButton, MobileChibi } from "./MobileUI";
import { bindMobileHomeSwipe } from "./mobileHomeSwipe";

const homeTabs = [
  { id: "chats", label: "聊天", icon: ChatCircleDots, art: "chat" },
  { id: "roles", label: "角色", icon: Users, art: "roles" },
  { id: "settings", label: "设置", icon: GearSix, art: "settings" },
] as const;
type HomeTab = typeof homeTabs[number]["id"];

function homeTabFor(view: WebViewState): HomeTab | null {
  if (view.kind === "roles-list") return view.mobilePage === "chats" ? "chats" : "roles";
  return view.kind === "settings" && view.mobilePage === "settings-home" ? "settings" : null;
}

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
  const tab = enabled ? homeTabFor(view) : null;
  const index = homeTabs.findIndex(item => item.id === tab);
  const swipeEnabled = index >= 0 && !view.tool && !view.imageKey;
  const content = useRef<HTMLDivElement>(null);
  const previousIndex = useRef(index);
  function openTab(next: HomeTab) {
    if (next === tab) return;
    if (next === "roles") routes.backToRoles();
    else if (next === "chats") void routes.openView({ ...webRoleListView(), mobilePage: "chats" });
    else void routes.openView({ ...webRoleListView(), kind: "settings", mobilePage: "settings-home" });
  }
  const latestOpenTab = useLatestRef(openTab);
  useLayoutEffect(() => {
    const previous = previousIndex.current;
    previousIndex.current = index;
    if (!content.current) return;
    if (previous >= 0 && index >= 0 && previous !== index) {
      content.current.dataset.homeArrival = index > previous ? "next" : "previous";
    } else delete content.current.dataset.homeArrival;
  }, [index]);
  useLayoutEffect(() => {
    if (!swipeEnabled || !content.current) return;
    return bindMobileHomeSwipe(content.current, step => {
      const next = homeTabs[index + step];
      if (next) latestOpenTab.current(next.id);
    });
  }, [index, swipeEnabled, latestOpenTab]);

  if (!enabled) return <>{children}</>;
  return <div className="mobile-workspace">
    <div className="mobile-workspace-content" ref={content}>
      {tab === "chats" ? <section className="mobile-chat-home">
        <header className="mobile-chat-home-header">
          <h1>聊天</h1>
          <MobileButton variant="paper" size="icon" aria-label="搜索角色或消息" onClick={() => routes.openTool("search")}><MagnifyingGlass /></MobileButton>
        </header>
        <div className="mobile-chat-list-scroll">
          <div className="mobile-chat-connection" role="status"><span data-ready={ready} />{ready ? "已连接" : connecting ? "正在连接…" : "连接已断开"}</div>
          <div className="mobile-chat-list">
            <RoleList roles={roles} activeRoleId="" unreadCounts={unreadCounts} bridgeReady={ready} now={new Date()}
              onOpenRole={id => { void routes.openRole(id); }}
              renderAvatar={item => <MobileAvatar src={roles.find(role => role.id === item.id)?.avatar_resource?.url ?? undefined} alt={item.name} fallback={item.name.slice(0, 1)} size="md" />} />
          </div>
          {!roles.length && ready ? <div className="mobile-chat-empty"><MobileChibi name="chat" size={54} /><p>还没有角色</p><MobileButton variant="paper" onClick={routes.backToRoles}>添加角色</MobileButton></div> : null}
        </div>
      </section> : children}
    </div>
    {tab && <nav className="mobile-bottom-navigation" data-tab={tab} aria-label="主要导航">
      {homeTabs.map(({ id, label, icon: Icon, art }) => <button key={id} type="button"
        aria-current={id === tab ? "page" : undefined} onClick={() => openTab(id)}>
        <span className="mobile-bottom-navigation-icon">{id === tab ? <MobileChibi name={art} size={30} /> : <Icon />}</span>
        <span>{label}</span>
      </button>)}
    </nav>}
  </div>;
}
