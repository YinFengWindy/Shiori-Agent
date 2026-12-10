import React, { useEffect, useRef, useSyncExternalStore, type ComponentType, type ReactNode, type RefObject } from "react";
import { ArrowLeft, ArrowClockwise, Gear, Info } from "@phosphor-icons/react";
import { SettingsToggleCard } from "@yinfengwindy/shiori-sdk";
import type { ClientAccount, ClientPhoneConversation } from "../api/responses.generated";
import { useClientApplication } from "../application/ClientApplication";
import type { ClientEditorIdentity } from "../navigation/clientLeaveGuard";
import { useClientNavigationContext, useClientOverlay } from "../navigation/ClientNavigation";
import { compactIconButtonClass, compactTextButtonClass } from "../shared/styles";
import { PhoneMessages } from "./PhoneMessages";
import { PhoneDraftEditor } from "./PhoneDraftEditor";
import type { PhoneWorkspaceOwner, PhoneView } from "./phoneWorkspace";
import { usePhoneWorkspaceState } from "./usePhoneWorkspace";
import { usePhoneClock } from "./usePhoneClock";
import { phoneConversationPreview, phoneSeparatorTime } from "./phoneChatPresentation";
import { formatChatListTime } from "../roles/roleChatPreview";

/** Optional native presentation consumes real data and guarded callbacks only. */
export type PhoneHomeSlot = {
  accounts: ClientAccount[] | null;
  conversations: ClientPhoneConversation[] | null;
  onOpen(accountId: string): void;
  onOpenSettings(): void;
};

/** A routed phone supplies this frame to reuse the workspace's guarded Back and header actions. */
export type PhonePageProps = {
  title: string;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onBack(): void;
  actions: ReactNode;
  children: ReactNode;
};

function PhonePanelFrame({ title, headingRef, onBack, actions, children }: PhonePageProps) {
  return <section className="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)]" aria-label="外部会话">
    <header className="flex items-center gap-2 border-b border-line p-3">
      <button className={compactIconButtonClass} onClick={onBack} aria-label="返回"><ArrowLeft /></button>
      <h2 ref={headingRef} tabIndex={-1} className="m-0 min-w-0 flex-1 truncate text-body-sm">{title}</h2>
      {actions}
    </header>
    {children}
  </section>;
}

/** Full shared phone feature; shells provide only their surface and other retained owners. */
export function PhoneWorkspace({ owner, retainedEditors, onClose, renderHome, settingsDecoration, routeFrame }: {
  owner: PhoneWorkspaceOwner;
  retainedEditors: () => readonly ClientEditorIdentity[];
  onClose: () => void;
  renderHome?: (props: PhoneHomeSlot) => ReactNode;
  settingsDecoration?: ReactNode;
  /** A direct route owns Back at home and closes the workspace after its guard commits. */
  routeFrame?: ComponentType<PhonePageProps>;
}) {
  const state = usePhoneWorkspaceState(owner);
  const { sessions } = useClientApplication();
  const session = useSyncExternalStore(sessions.subscribe, sessions.getSnapshot, sessions.getSnapshot);
  const roleName = session.roles.find(role => role.id === state.roleId)?.name || "角色";
  const navigation = useClientNavigationContext(), view = state.view, now = usePhoneClock();
  const heading = useRef<HTMLHeadingElement>(null);
  const go = (next: PhoneView) => {
    void navigation.request({ retainedEditors: [...retainedEditors(), ...owner.retainedEditors(next)], commit() { owner.navigate(next); } });
  };
  const close = () => {
    void navigation.request({ retainedEditors: retainedEditors(), commit() { owner.close(); onClose(); } });
  };
  const back = () => {
    if (view.kind === "home") {
      if (routeFrame) onClose();
      else close();
    }
    else if (view.kind === "settings" || view.kind === "account") go({ kind: "home" });
    else if (view.kind === "chat") go({ kind: "account", accountId: view.accountId });
    else if (view.kind === "member") go({ kind: view.from, accountId: view.accountId, threadId: view.threadId });
    else go({ kind: "chat", accountId: view.accountId, threadId: view.threadId });
  };
  // One inner registration handles successive phone levels; home belongs to the route.
  useClientOverlay(!routeFrame || view.kind !== "home", { dismiss: back });
  useEffect(() => { heading.current?.focus(); }, [view]);
  const account = "accountId" in view ? state.accounts?.find(item => item.id === view.accountId) : null;
  const conversation = "threadId" in view
    ? state.conversations?.find(item => item.thread_id === view.threadId && item.account_id === view.accountId) : null;
  const relevant = state.drafts.filter(draft => view.kind === "settings" ? draft.kind === "defaults"
    : "threadId" in view && draft.roleId === state.roleId && draft.threadId === view.threadId
      && (view.kind === "member" ? draft.kind === "member" && draft.senderId === view.senderId : draft.kind !== "member"));
  const cap = relevant.find(draft => draft.kind === "cap");
  const title = view.kind === "home" ? "外部会话" : view.kind === "settings" ? "旁听设置"
    : conversation?.display_name || account?.display_name || "会话";
  const externalInfo = conversation && !conversation.is_user_chat;
  const homeProps: PhoneHomeSlot = {
    accounts: state.accounts, conversations: state.conversations,
    onOpen: accountId => go({ kind: "account", accountId }), onOpenSettings: () => go({ kind: "settings" }),
  };
  const Frame = routeFrame ?? PhonePanelFrame;
  return <Frame title={title} onBack={back} headingRef={heading} actions={<>
      {view.kind === "chat" && state.error ? <span role="alert" className="text-caption text-ink-muted">{state.error}</span> : null}
      <button className={compactIconButtonClass} aria-label="刷新会话" onClick={() => void owner.refresh()}><ArrowClockwise /></button>
      {view.kind === "home" ? <button className={compactIconButtonClass} aria-label="旁听设置" onClick={homeProps.onOpenSettings}><Gear /></button> : null}
      {view.kind === "chat" && externalInfo ? <button className={compactIconButtonClass} aria-label="聊天信息" onClick={() => go({ ...view, kind: "info" })}><Info /></button> : null}
  </>}>
    {view.kind === "chat" && conversation ? (
      <PhoneMessages key={`${state.lifetime}:${state.roleId}:${conversation.thread_id}`} roleId={state.roleId} conversation={conversation}
        onMember={externalInfo ? senderId => go({ ...view, kind: "member", senderId, from: "chat" }) : undefined} />
    ) : <div className="grid min-h-0 content-start gap-3 overflow-y-auto p-3">
      {state.error ? <p role="alert">{state.error}</p> : null}
      {state.loading ? <p role="status">正在读取…</p> : null}
      {view.kind === "home" ? renderHome ? renderHome(homeProps) : <>
        {state.accounts?.map(item => <button key={item.id} className={compactTextButtonClass} onClick={() => homeProps.onOpen(item.id)}>
          {item.display_name || item.platform_account_id} · {item.platform} · {item.connection === "online" ? "在线" : "离线"}
        </button>)}
        {state.accounts?.length === 0 ? <p role="status">还没有账号</p> : null}
      </> : null}
      {view.kind === "account" ? <>
        {state.conversations?.filter(item => item.account_id === view.accountId).map(item => <button key={item.thread_id} className={compactTextButtonClass} onClick={() => go({ kind: "chat", accountId: view.accountId, threadId: item.thread_id })}>
          <span>{item.avatar_resource?.url ? <img src={item.avatar_resource.url} alt="" className="inline h-7 w-7 rounded-full" /> : null}{item.display_name}</span>
          <span className="block truncate text-caption text-ink-muted">
            {phoneConversationPreview(item)}
          </span>
          <time className="text-caption text-ink-muted">{formatChatListTime(item.last_message.timestamp, now)}</time>
        </button>)}
        {state.conversations && !state.conversations.some(item => item.account_id === view.accountId) ? <p role="status">暂无会话</p> : null}
      </> : null}
      {"threadId" in view && !conversation && !state.loading ? <p role="status">会话已不可访问，请返回列表。</p> : null}
      {view.kind === "settings" ? settingsDecoration : null}
      {view.kind === "info" && externalInfo ? <>
        <section className="grid gap-1">
          <h3 className="text-body-sm">{conversation.chat_type === "group" ? "群信息" : "聊天信息"}</h3>
          <span className="text-caption text-ink-muted">{conversation.chat_type === "group" ? "群名" : "对方"}：{conversation.display_name}</span>
          <span className="text-caption text-ink-muted">渠道：{conversation.channel}</span>
          <span className="text-caption text-ink-muted">经由账号：{account?.display_name || account?.platform_account_id || "未关联账号"}</span>
        </section>
        <section>
          <h3 className="text-body-sm">{conversation.chat_type === "group" ? "群成员" : "成员"}</h3>
          {state.members.map(member => <button key={member.sender_id} className={compactTextButtonClass}
            onClick={() => go({ ...view, kind: "member", senderId: member.sender_id, from: "info" })}>{member.call_name} · {member.brief}</button>)}
          {!state.members.length ? <p className="text-caption text-ink-muted">暂无成员档案</p> : null}
        </section>
      </> : null}
      {(view.kind === "settings" || externalInfo && (view.kind === "info" || view.kind === "member"))
        ? relevant.filter(draft => draft.kind !== "cap").map(draft => <PhoneDraftEditor key={draft.identity.key} owner={owner} draft={draft} />) : null}
      {view.kind === "info" && externalInfo ? <>
        <section><h3 className="text-body-sm">最近动态</h3><p className="whitespace-pre-wrap text-body-sm">{state.activity || "暂无活动"}</p></section>
        {conversation.listening_supported && cap ? <section className="grid gap-2">
          <h3 className="text-body-sm">旁听</h3>
          {state.listening ? <>
            <SettingsToggleCard compact checked={state.listening.enabled} disabled={cap.loading || cap.pending || cap.unknown} ariaLabel="旁听本群"
              onChange={enabled => void owner.setListening(conversation.thread_id, enabled)} />
            <p className="text-caption text-ink-muted">默认每日上限 {state.listening.default_daily_cap}</p>
            <ol aria-label="开关记录" className="m-0 grid list-none gap-1 p-0">
              {state.listening.toggles.map((toggle, index) => <li key={`${toggle.at}:${index}`} className="text-caption text-ink-muted">
                {phoneSeparatorTime(toggle.at, now)} · {toggle.operator === "user" ? "我" : roleName} · {toggle.enabled ? "开启" : "关闭"}
              </li>)}
            </ol>
          </> : null}
          <PhoneDraftEditor owner={owner} draft={cap} />
        </section> : null}
        {state.infoError ? <p role="alert">{state.infoError}</p> : null}
        <button className={compactTextButtonClass} onClick={() => void owner.readInfo(conversation.thread_id)}>重新读取信息</button>
      </> : null}
    </div>}
  </Frame>;
}
