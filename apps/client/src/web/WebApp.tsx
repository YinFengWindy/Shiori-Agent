import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Images, ArrowClockwise, Gear, MagnifyingGlass, Smiley } from "@phosphor-icons/react";
import { cx, iconButtonClass, inputClass, cardClass } from "@yinfengwindy/shiori-sdk";
import { ChatSurface } from "../chat/ChatSurface";
import { ChatImageLightbox } from "../chat/ChatImageLightbox";
import { useChatMedia } from "../chat/useChatMedia";
import { useChatContext } from "../chat/useChatContext";
import { ChatContextRing } from "../chat/ChatContextRing";
import { isCompactCommand } from "../chat/chatContextActions";
import { ChatModelMenu } from "../chat/ChatModelMenu";
import { ChatStatusCore } from "../chat/ChatStatusCore";
import { createRoleFormFromRole, createEmptyRoleForm } from "../roles/roleFormState";
import { resolveCurrentMood, resolveCurrentMoodUpdatedAt, resolveCurrentThought, resolveMoodIllustration } from "../roles/roleMoodSelectors";
import { WebSearchDialog } from "./WebSearchDialog";
import { WebStatusDialog } from "./WebStatusDialog";
import { ClientHostProvider, useClientHost } from "../platform/ClientHost";
import { RoleList } from "../roles/RoleList";
import { copyTextToClipboard } from "../shared/clipboard";
import { primaryButtonClass } from "../shared/styles";
import { useWebClient, type WebClient } from "./useWebClient";
import { useWebClientHost } from "./useWebClientHost";
import { useWebNavigation } from "./useWebNavigation";
import { webRoleListView, type WebViewState } from "./webHistory";
import { useRoleEditor } from "../roles/useRoleEditor";
import { useRoleCreation } from "../roles/useRoleCreation";
import { useRoleAssets } from "../roles/useRoleAssets";
import { useRoleCardExport } from "../roles/useRoleCardExport";
import { RoleConfirmDialog } from "../roles/RoleConfirmDialog";
import { WebRoleWorkspace } from "./WebRoleWorkspace";
import { ClientApplicationProvider } from "../application/ClientApplication";
import { useClientConversation } from "../application/useClientConversation";
import { ClientNavigationProvider, useClientNavigation } from "../navigation/ClientNavigation";
import { useClientSessionSnapshot } from "../session/useClientSessionSnapshot";
import { useWindowActivity } from "../shared/useWindowActivity";
import { ClientNotice } from "../feedback/ClientNotice";
import { useWebMessageNavigation } from "./useWebMessageNavigation";
import { useSettingsPageController } from "../settings/useSettingsPageController";
import { SettingsControllerProvider } from "../settings/SettingsContext";
import { useOnboardingController } from "../onboarding/useOnboardingController";
import { OnboardingFlow } from "../onboarding/OnboardingFlow";
import { useWebOnboardingHost } from "./useWebOnboardingHost";
import { WebSettingsWorkspace } from "./WebSettingsWorkspace";

/** The shell owns routes; shared services remain outside navigable content. */
export function WebApp() {
  const [view, setView] = useState<WebViewState>(webRoleListView);
  const client = useWebClient({ roleId: view.roleId, onAuthorizationChanged: () => setView(webRoleListView()) });
  const snapshot = useClientSessionSnapshot(client.services.sessions);
  const host = useWebClientHost(client, snapshot.scope, view.roleId);
  const editor = useRoleEditor({ services: client.services, lifetime: client.lifetime });
  const creation = useRoleCreation({ services: client.services, host, lifetime: client.lifetime });
  const assets = useRoleAssets({ services: client.services, host, editor });
  const exporting = useRoleCardExport({ services: client.services, host, lifetime: client.lifetime });
  const settings = useSettingsPageController({ services: client.services, lifetime: client.lifetime,
    ready: client.status === "ready", activate: view.kind === "settings" });
  const currentEditor = view.kind === "role-create" ? creation.navigationEditor
    : view.kind === "role-detail" || view.kind === "role-assets" ? editor.navigationEditor : null;
  const navigation = useClientNavigation({ lifetime: client.lifetime, editor: currentEditor });
  const routes = useWebNavigation({
    lifetime: client.lifetime, view, navigation, hasUnsavedChanges: Boolean(currentEditor?.dirty || settings.dirty || settings.newModel),
    commit: next => {
      if (next.kind === "role-detail" || next.kind === "role-assets") {
        if (!client.services.sessions.getSnapshot().roles.some(role => role.id === next.roleId)) { setView(webRoleListView()); return; }
        editor.open(next.roleId);
      }
      setView(next.kind === "role-create" ? { ...next, draftId: creation.targetId } : next);
      if (next.kind === "chat" && next.roleId && (next.roleId !== view.roleId || view.kind !== "chat") && client.status === "ready") void client.services.sessions.sync(next.roleId);
    },
    report: error => client.services.sessions.report(String(error), view.roleId),
  });
  const onboardingHost = useWebOnboardingHost(client, routes, snapshot.scope);
  const onboarding = useOnboardingController({ services: client.services, settings: settings.owner, host: onboardingHost,
    ready: client.status === "ready" && Boolean(snapshot.scope), lifetime: client.lifetime });
  useEffect(() => {
    const update = () => document.documentElement.style.setProperty("--client-height", (window.visualViewport?.height ?? window.innerHeight) + "px");
    update(); window.visualViewport?.addEventListener("resize", update);
    return () => window.visualViewport?.removeEventListener("resize", update);
  }, []);
  return <ClientApplicationProvider services={client.services}>
    <ClientHostProvider host={host}><SettingsControllerProvider controller={settings}>
      <ClientNavigationProvider navigation={navigation}>
        <WebWorkspace client={client} view={view} routes={routes} editor={editor} creation={creation} assets={assets} exporting={exporting}
          settings={settings} onboarding={onboarding} />
        <RoleConfirmDialog open={Boolean(navigation.confirmation)} title="离开当前角色" description="未保存的修改会被丢弃。" confirmLabel="放弃修改并离开"
          busy={navigation.confirmation?.busy} onClose={navigation.cancelLeave}
          onConfirm={() => { void navigation.confirmLeave().catch(error => client.services.sessions.report(String(error), view.roleId)); }}>
          <ClientNotice tone="error" message={navigation.confirmation?.error ?? ""} />
        </RoleConfirmDialog>
      </ClientNavigationProvider>
    </SettingsControllerProvider></ClientHostProvider>
  </ClientApplicationProvider>;
}

function WebWorkspace({ client, view, routes, editor, creation, assets, exporting, settings, onboarding }: {
  client: WebClient; view: WebViewState; routes: ReturnType<typeof useWebNavigation>;
  editor: ReturnType<typeof useRoleEditor>; creation: ReturnType<typeof useRoleCreation>;
  assets: ReturnType<typeof useRoleAssets>; exporting: ReturnType<typeof useRoleCardExport>;
  settings: ReturnType<typeof useSettingsPageController>;
  onboarding: ReturnType<typeof useOnboardingController>;
}) {
  const [settingsSection, setSettingsSection] = useState<React.ComponentProps<typeof WebSettingsWorkspace>["section"]>("models");
  const host = useClientHost();
  const activity = useWindowActivity();
  const conversation = useClientConversation({ roleId: view.roleId, ready: client.status === "ready", visible: activity.visible && view.kind === "chat" });
  const snapshot = useClientSessionSnapshot(client.services.sessions);
  const chat = { ...client, ...conversation, roles: snapshot.roles, unreadCounts: snapshot.unreadCounts, roleId: view.roleId };
  const setError = (message: string) => client.services.sessions.report(message, view.roleId);
  const endRef = useRef<HTMLDivElement | null>(null);
  const [name, setName] = useState("我的手机");
  const [pairing, setPairing] = useState(false);
  const role = conversation.role;
  const media = useChatMedia(view.roleId, client.status === "ready" && view.kind === "chat");
  const images = media.entries, image = media.selectedEntry;
  const currentMedia = media.scope === snapshot.scope && media.roleId === view.roleId && client.status === "ready";
  const mediaError = currentMedia ? media.error : "", mediaNotice = currentMedia ? media.notice : "";
  const { navigator, error: navigationError, highlightedMessageKey, jumpToMessage, onMessageNavigationTargetMounted } =
    useWebMessageNavigation(view.roleId, client.status === "ready" && view.kind === "chat", (roleId, current) => routes.openRole(roleId, current));
  const context = useChatContext(view.roleId, conversation.session?.key ?? "", client.status === "ready" && view.kind === "chat", chat.sending);
  const moodSource = { activeSession: conversation.session, detailRole: role,
    roleForm: role ? createRoleFormFromRole(role) : createEmptyRoleForm(), useRoleForm: false };
  const currentMood = resolveCurrentMood(moodSource);
  const selectImage = media.select;
  const selectedRouteImage = useRef("");
  useEffect(() => {
    if (!view.imageKey) { selectedRouteImage.current = ""; return; }
    if (selectedRouteImage.current !== view.imageKey && images.some(entry => entry.historyKey === view.imageKey)) {
      selectedRouteImage.current = view.imageKey; selectImage(view.imageKey);
    }
  }, [view.imageKey, images, selectImage]);
  const { openRole, backToRoles, openImage, closeImage } = routes;
  const showImage = (key: string) => { media.select(key); openImage(key); };
  const stepImage = (offset: number) => { const next = images[media.selectedIndex + offset]; if (next) showImage(next.historyKey); };
  const openSettings = () => { void routes.openView({ kind: "settings", roleId: "", imageKey: "", draftId: "" }); };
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
        <ClientNotice tone="error" message={conversation.error || snapshot.errors[""] || navigationError || ""} />
        <ClientNotice tone="error" message={mediaError} action={mediaError ? { label: "重新读取图片", busy: media.loading, run: media.refresh } : undefined} />
        <ClientNotice tone="info" message={mediaNotice} />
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
        ) : onboarding.visible && view.kind !== "settings" && client.status === "ready" ? (
          <OnboardingFlow controller={onboarding} creation={creation} onOpenSettings={openSettings} />
        ) : (
          <div className="client-workspace client-chat-open">
            <aside className="client-roles border-line-soft">
              <header className="flex items-center justify-between p-4">
                <button type="button" className={iconButtonClass} aria-label="角色管理" onClick={backToRoles}>Shiori</button>
                <button type="button" className={iconButtonClass} aria-label="搜索角色或消息" onClick={() => routes.openTool("search")}><MagnifyingGlass /></button>
                <button type="button" className={iconButtonClass} aria-label="设置" onClick={openSettings}><Gear /></button>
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
            <section className={cx("client-chat min-h-0 min-w-0", view.kind !== "chat" && "client-role-workspace")}>
              {view.kind === "roles-list" ? <nav className="client-toolbar flex items-center justify-end gap-2 border-b border-line-soft px-3 py-2">
                <button type="button" className={iconButtonClass} aria-label="搜索角色或消息" onClick={() => routes.openTool("search")}><MagnifyingGlass /></button>
                <button type="button" className={iconButtonClass} aria-label="打开设置" onClick={openSettings}><Gear /></button>
                <button type="button" className={iconButtonClass} aria-label="重新连接后端" onClick={() => void chat.connect()}><ArrowClockwise /></button>
              </nav> : null}
              {view.kind === "settings" ? <WebSettingsWorkspace controller={settings} section={settingsSection} onSection={setSettingsSection}
                onBack={backToRoles} /> : <WebRoleWorkspace view={view} routes={routes} ready={client.status === "ready"} editor={editor} creation={creation} assets={assets} exporting={exporting} />}
              {view.kind === "chat" ? role ? (
                <>
                  <nav className="client-toolbar flex items-center gap-2 border-b border-line-soft px-3 py-2">
                    <button type="button" className={iconButtonClass} aria-label="打开设置" onClick={openSettings}><Gear /></button>
                    <button type="button" className={iconButtonClass} aria-label="返回角色列表" onClick={backToRoles}><ArrowLeft /></button>
                    <button type="button" className={iconButtonClass} aria-label="搜索角色或消息" onClick={() => routes.openTool("search")}><MagnifyingGlass /></button>
                    <button type="button" className={iconButtonClass} aria-label="查看角色状态" onClick={() => routes.openTool("status")}><Smiley /></button>
                    <span className="flex-1 text-ink-muted" role="status">{chat.status === "offline" ? "连接已断开" : chat.status === "connecting" ? "正在连接…" : media.loading ? "正在读取图片…" : ""}</span>
                    <button type="button" className={iconButtonClass} aria-label="查看聊天图片" disabled={!images.length}
                      onClick={() => showImage(image?.historyKey ?? images.at(-1)!.historyKey)}><Images /></button>
                  </nav>
                  <ChatSurface
                    onOpenRoleDetail={() => void routes.openView({ kind: "role-detail", roleId: view.roleId, imageKey: "", draftId: "" })}
                    activeRole={role} activeRoleId={chat.roleId} activeSession={chat.session}
                    bridgeReady={chat.status === "ready"} conversationEndRef={endRef} headerTitle={role.name}
                    highlightedMessageKey={highlightedMessageKey} sending={chat.sending} cancelling={chat.cancelling}
                    onMessageNavigationTargetMounted={onMessageNavigationTargetMounted}
                    visibleIllustrationUrl={role.chat_background_resource?.url ?? ""} windowVisible
                    onOpenChatImagePreview={({ historyKey }) => showImage(historyKey)}
                    composerLeading={<ChatModelMenu activeRoleId={view.roleId} bridgeReady={client.status === "ready"} onOpenSettings={openSettings} />}
                    composerTrailing={<ChatContextRing status={context.status} busy={context.busy} notice={context.notice} unavailable={context.unavailable} onCompact={context.compact} />}
                    onComposerCommand={async content => { if (!isCompactCommand(content)) return false; await context.compact(); return true; }}
                    onJumpToMessage={jumpToMessage}
                    onCopyMessage={text => void copyTextToClipboard(text).catch(error => setError(String(error)))}
                    onSendMessage={chat.send} onCancelChat={() => void chat.cancel()} onLoadOlderMessages={chat.loadOlder}
                    onRetryFailedTurn={errorKey => void chat.retry(errorKey)}
                  />
                </>
              ) : <div className="grid h-full place-items-center text-ink-muted">选择一个角色</div> : null}
            </section>
          </div>
        )}
        <WebSearchDialog open={view.tool === "search"} onClose={routes.closeTool}
          onSelect={result => { void navigator.locate({ roleId: result.roleId, ...(result.matchedMessageId ? { messageId: result.matchedMessageId } : {}) }); }} />
        <WebStatusDialog open={view.tool === "status"} onClose={routes.closeTool}>
          <ChatStatusCore roleId={view.roleId} currentMood={currentMood} moodScope={view.roleId + "|" + conversation.session?.key}
            moodUpdatedAt={resolveCurrentMoodUpdatedAt(conversation.session, view.roleId)}
            moodIllustrationUrl={host.assetUrl(resolveMoodIllustration(moodSource))} roleSelfView={resolveCurrentThought(conversation.session, view.roleId)} />
        </WebStatusDialog>
        <ChatImageLightbox
          open={Boolean(view.imageKey && image)} imagePath={image?.resourceId ?? ""}
          canGoToNext={media.canNext} canGoToPrevious={media.canPrevious}
          canLocateMessage={Boolean(image)} onClose={closeImage}
          onGoToNext={() => stepImage(1)} onGoToPrevious={() => stepImage(-1)}
          notice={mediaNotice}
          save={{ enabled: Boolean(image), busy: media.action === "saving", run: () => void media.save() }}
          addToLibrary={{ enabled: Boolean(image) && media.action !== "unknown", busy: media.action === "saving", run: () => void media.add() }}
          onLocateMessage={() => { if (image) void navigator.locate({ roleId: view.roleId, messageId: image.messageId }); }}
        />
      </main>
  );
}
