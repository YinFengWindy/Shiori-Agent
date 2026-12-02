import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Images, ArrowClockwise } from "@phosphor-icons/react";
import { cx, iconButtonClass, inputClass, cardClass } from "@yinfengwindy/shiori-sdk";
import { ChatSurface } from "../chat/ChatSurface";
import { ChatImageLightbox } from "../chat/ChatImageLightbox";
import { collectChatImageHistoryFromMessages, findChatImageHistoryIndex } from "../chat/chatImageHistory";
import { ClientHostProvider } from "../platform/ClientHost";
import { RoleList } from "../roles/RoleList";
import { copyTextToClipboard } from "../shared/clipboard";
import { primaryButtonClass } from "../shared/styles";
import { useWebClient, type WebClient } from "./useWebClient";
import { useWebClientHost } from "./useWebClientHost";
import { useWebNavigation } from "./useWebNavigation";
import type { WebViewState } from "./webHistory";
import { ClientApplicationProvider } from "../application/ClientApplication";
import { useClientConversation } from "../application/useClientConversation";
import { ClientNavigationProvider, useClientNavigation } from "../navigation/ClientNavigation";
import { useClientSessionSnapshot } from "../session/useClientSessionSnapshot";
import { useWindowActivity } from "../shared/useWindowActivity";
import { ClientNotice } from "../feedback/ClientNotice";
import { useWebMessageNavigation } from "./useWebMessageNavigation";

/** The shell owns routes; shared services remain outside navigable content. */
export function WebApp() {
  const [view, setView] = useState<WebViewState>({ roleId: "", imageKey: "" });
  const client = useWebClient({ roleId: view.roleId, onAuthorizationChanged: () => setView({ roleId: "", imageKey: "" }) });
  const snapshot = useClientSessionSnapshot(client.services.sessions);
  const host = useWebClientHost(client, snapshot.scope, view.roleId);
  const navigation = useClientNavigation({ lifetime: client.lifetime, editor: null });
  const routes = useWebNavigation({
    lifetime: client.lifetime, view, navigation,
    commit: next => {
      setView(next);
      if (next.roleId && next.roleId !== view.roleId && client.status === "ready") void client.services.sessions.sync(next.roleId);
    },
    report: error => client.services.sessions.report(String(error), view.roleId),
  });
  useEffect(() => {
    const update = () => document.documentElement.style.setProperty("--client-height", (window.visualViewport?.height ?? window.innerHeight) + "px");
    update(); window.visualViewport?.addEventListener("resize", update);
    return () => window.visualViewport?.removeEventListener("resize", update);
  }, []);
  return <ClientApplicationProvider services={client.services}>
    <ClientHostProvider host={host}>
      <ClientNavigationProvider navigation={navigation}>
        <WebWorkspace client={client} view={view} routes={routes} />
      </ClientNavigationProvider>
    </ClientHostProvider>
  </ClientApplicationProvider>;
}

function WebWorkspace({ client, view, routes }: {
  client: WebClient; view: WebViewState; routes: ReturnType<typeof useWebNavigation>;
}) {
  const activity = useWindowActivity();
  const conversation = useClientConversation({ roleId: view.roleId, ready: client.status === "ready", visible: activity.visible });
  const snapshot = useClientSessionSnapshot(client.services.sessions);
  const chat = { ...client, ...conversation, roles: snapshot.roles, unreadCounts: snapshot.unreadCounts, roleId: view.roleId };
  const setError = (message: string) => client.services.sessions.report(message, view.roleId);
  const endRef = useRef<HTMLDivElement | null>(null);
  const [name, setName] = useState("我的手机");
  const [pairing, setPairing] = useState(false);
  const role = conversation.role;
  const images = collectChatImageHistoryFromMessages(conversation.session?.messages ?? []);
  const imageIndex = view.imageKey ? findChatImageHistoryIndex(images, view.imageKey) : -1;
  const image = images[imageIndex];
  const { highlightedMessageKey, jumpToMessage, onMessageNavigationTargetMounted } =
    useWebMessageNavigation(snapshot.scope, view.roleId, conversation.session);
  const { openRole, backToRoles, openImage, closeImage } = routes;
  async function pair() {
    if (pairing) return;
    setPairing(true);
    try { await chat.pair(name); } finally { setPairing(false); }
  }

  return (
      <main className="client-app bg-gradient-app text-ink">
        {client.authError || client.status === "offline" ? (
          <ClientNotice tone="error" message={client.authError || "连接已断开"}
            action={{ label: "重新连接", busy: client.status === "connecting", run: client.connect }} />
        ) : null}
        <ClientNotice tone="error" message={conversation.error || snapshot.errors[""] || ""} />
        {chat.status === "pairing" ? (
          <form className={cx(cardClass, "m-auto grid w-full max-w-sm gap-4 p-6")}
            onSubmit={event => { event.preventDefault(); void pair(); }}>
            <h1 className="font-display text-title">连接 Shiori</h1>
            {chat.pairToken ? (
              <>
                <label className="grid gap-2">设备名称
                  <input className={inputClass} value={name} onChange={event => setName(event.target.value)} maxLength={80} required />
                </label>
                <button className={primaryButtonClass} type="submit" disabled={pairing}>
                  {pairing ? "正在配对…" : "配对"}
                </button>
              </>
            ) : <p>请用电脑端生成的二维码配对</p>}
          </form>
        ) : chat.status === "connecting" && !chat.roles.length ? (
          <div role="status" className="m-auto">正在连接…</div>
        ) : (
          <div className={cx("client-workspace", chat.roleId && "client-chat-open")}>
            <aside className="client-roles border-line-soft">
              <header className="flex items-center justify-between p-4">
                <h1 className="font-display text-title">Shiori</h1>
                <button className={iconButtonClass} type="button" aria-label="重新连接" onClick={() => void chat.connect()}><ArrowClockwise /></button>
              </header>
              <div className="grid content-start gap-2 overflow-auto p-3">
                <RoleList roles={chat.roles} activeRoleId={chat.roleId} unreadCounts={chat.unreadCounts} bridgeReady={chat.status === "ready"}
                  now={new Date()} onOpenRole={openRole} renderAvatar={item => {
                    const avatar = chat.roles.find(value => value.id === item.id)?.avatar_resource?.url;
                    return avatar
                      ? <img src={avatar} alt="" className="h-8 w-8 rounded-full object-cover" />
                      : <span className="grid h-8 w-8 place-items-center rounded-full bg-surface-soft">{item.name.slice(0, 1)}</span>;
                  }} />
                {!chat.roles.length && chat.status === "ready" ? <p className="p-4 text-ink-muted">还没有角色</p> : null}
              </div>
            </aside>
            <section className="client-chat min-h-0 min-w-0">
              {role ? (
                <>
                  <nav className="client-toolbar flex items-center gap-2 border-b border-line-soft px-3 py-2">
                    <button type="button" className={iconButtonClass} aria-label="返回角色列表" onClick={backToRoles}><ArrowLeft /></button>
                    <span className="flex-1 text-ink-muted" role="status">{chat.status === "offline" ? "连接已断开" : chat.status === "connecting" ? "正在连接…" : ""}</span>
                    <button type="button" className={iconButtonClass} aria-label="查看聊天图片" disabled={!images.length}
                      onClick={() => openImage(images.at(-1)!.historyKey)}><Images /></button>
                  </nav>
                  <ChatSurface
                    activeRole={role} activeRoleId={chat.roleId} activeSession={chat.session}
                    bridgeReady={chat.status === "ready"} conversationEndRef={endRef} headerTitle={role.name}
                    highlightedMessageKey={highlightedMessageKey} sending={chat.sending} cancelling={chat.cancelling}
                    onMessageNavigationTargetMounted={onMessageNavigationTargetMounted}
                    visibleIllustrationUrl={role.chat_background_resource?.url ?? ""} windowVisible
                    onOpenChatImagePreview={({ historyKey }) => openImage(historyKey)}
                    onJumpToMessage={jumpToMessage}
                    onCopyMessage={text => void copyTextToClipboard(text).catch(error => setError(String(error)))}
                    onSendMessage={chat.send} onCancelChat={() => void chat.cancel()} onLoadOlderMessages={chat.loadOlder}
                    onRetryFailedTurn={errorKey => void chat.retry(errorKey)}
                  />
                </>
              ) : <div className="grid h-full place-items-center text-ink-muted">选择一个角色</div>}
            </section>
          </div>
        )}
        <ChatImageLightbox
          open={Boolean(image)} imagePath={image?.resourceId ?? ""}
          canGoToNext={imageIndex >= 0 && imageIndex < images.length - 1} canGoToPrevious={imageIndex > 0}
          canLocateMessage={Boolean(image)} onClose={closeImage}
          onGoToNext={() => openImage(images[imageIndex + 1]!.historyKey)}
          onGoToPrevious={() => openImage(images[imageIndex - 1]!.historyKey)}
          onLocateMessage={() => { closeImage(); if (image) jumpToMessage(image.messageId); }}
        />
      </main>
  );
}
