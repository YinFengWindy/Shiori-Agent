import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { androidRequest, hasAndroidHost } from "../android/nativeBridge";
import { ArrowLeft, Images, ArrowClockwise, Gear, MagnifyingGlass, Smiley, ListChecks, DeviceMobile } from "@phosphor-icons/react";
import { cx, iconButtonClass, inputClass, cardClass, useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ChatSessionScrollState } from "../chat/chatScrollController";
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
import { MobileChatSearchPage, WebSearchDialog } from "./WebSearchDialog";
import { WebStatusDialog } from "./WebStatusDialog";
import { ClientHostProvider, useClientHost } from "../platform/ClientHost";
import { RoleList } from "../roles/RoleList";
import { copyTextToClipboard } from "../shared/clipboard";
import { primaryButtonClass } from "../shared/styles";
import { useWebClient, type WebClient } from "./useWebClient";
import { useWebClientHost } from "./useWebClientHost";
import { useWebNavigation } from "./useWebNavigation";
import { webRoleListView, type WebViewState, type WebSettingsSection } from "./webHistory";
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
import { useAccountsController } from "../accounts/useAccounts";
import { useRemoteAccessController } from "../access/useRemoteAccess";
import { useInstanceController } from "../instance/useInstance";
import { HostActionConfirmation } from "../instance/HostActionConfirmation";
import { useDiagnosticsController } from "../diagnostics/useDiagnostics";
import { usePluginCatalogController, usePluginTrustController } from "../plugins/usePluginCatalog";
import { PluginTrustDialog } from "../plugins/PluginTrustDialog";
import { usePluginPackageController } from "../plugins/usePluginPackage";
import { usePluginConfigController } from "../plugins/usePluginConfig";
import { PluginPackageDialogs } from "../plugins/PluginPackageDialogs";
import { useRoleTasks, useRoleTasksController } from "../tasks/useRoleTasks";
import { RoleTasksPanel } from "../tasks/RoleTasksPanel";
import { usePhoneWorkspace } from "../phone/usePhoneWorkspace";
import { MobileChatPhonePage, WebPhoneDialog } from "./WebPhoneDialog";
import { isMobileClient } from "../mobile/MobileUI";
import { MobilePairingPage } from "../mobile/MobilePairingPage";
import { MobileWorkspace } from "../mobile/MobileWorkspace";
import { MobileChatLayout } from "../mobile/MobileChatLayout";
import { MobileChatTasksPage } from "../mobile/MobileChatTasksPage";
import { MobileChatToolPage } from "../mobile/MobileChatToolPage";
import { MobileChatGallery } from "../mobile/MobileChatGallery";
import type { RoleSearchResult } from "../search/clientSearch";
import { MobileChatMenu } from "../mobile/MobileChatMenu";

function initialView(): WebViewState {
  return isMobileClient() ? { ...webRoleListView(), mobilePage: "chats" } : webRoleListView();
}

/** The shell owns routes; shared services remain outside navigable content. */
export function WebApp() {
  const [view, setView] = useState<WebViewState>(initialView);
  const [lastSettingsSection, setLastSettingsSection] = useState<WebSettingsSection>("models");
  const client = useWebClient({ roleId: view.roleId, onAuthorizationChanged: () => setView(initialView()) });
  const snapshot = useClientSessionSnapshot(client.services.sessions);
  const host = useWebClientHost(client, snapshot.scope, view.roleId);
  const editor = useRoleEditor({ services: client.services, lifetime: client.lifetime });
  const creation = useRoleCreation({ services: client.services, host, lifetime: client.lifetime });
  const assets = useRoleAssets({ services: client.services, host, editor });
  const exporting = useRoleCardExport({ services: client.services, host, lifetime: client.lifetime });
  const accounts = useAccountsController(client.services, client.status === "ready");
  const access = useRemoteAccessController(client.services, client.status === "ready");
  const instance = useInstanceController(client.services, client.status === "ready");
  const diagnostics = useDiagnosticsController(client.services, host, instance);
  const catalog = usePluginCatalogController(client.services, client.status === "ready");
  const trust = usePluginTrustController(client.services, catalog);
  const packages = usePluginPackageController(client.services, host, catalog);
  const config = usePluginConfigController(client.services, catalog);
  const tasksOwner = useRoleTasksController(client.services);
  const phoneOwner = usePhoneWorkspace(client.services, client.status === "ready");
  const settings = useSettingsPageController({ services: client.services, lifetime: client.lifetime,
    ready: client.status === "ready", activate: view.kind === "settings" });
  const editorSources = useMemo(() => [editor.editorSource, creation.editorSource, accounts.editorSource, phoneOwner.editorSource, access.editorSource, packages.editorSource, config.editorSource, settings.editorSource], [editor.editorSource, creation.editorSource, accounts, phoneOwner, access, packages, config, settings.editorSource]);
  const navigation = useClientNavigation({ lifetime: client.lifetime, editorSources });
  const retainedPhonePeers = () => editorSources.filter(source => source !== phoneOwner.editorSource).flatMap(source => source.getSnapshot().map(item => item.identity));
  const retainedEditors = (next: WebViewState) => {
    const peers = (next.kind === "role-detail" || next.kind === "role-assets") && editor.roleId === next.roleId
      ? [...editor.editorSource.getSnapshot().map(item => item.identity), ...accounts.retainedEditors(next.roleId)]
      : next.kind === "role-create" && next.draftId === creation.targetId ? creation.editorSource.getSnapshot().map(item => item.identity)
        : next.kind === "settings" && next.settingsSection === "access" ? access.retainedEditors()
          : next.kind === "settings" && next.settingsSection === "plugins" ? next.pluginConfig ? config.retainedEditors(next.pluginConfig) : packages.retainedEditors() : [];
    // Settings deliberately survive all in-client routes; only leaving the client discards them.
    const retained = [...peers, ...settings.editorSource.getSnapshot().map(item => item.identity)];
    return (next.tool === "phone" || next.mobilePage === "chat-phone") && phoneOwner.getSnapshot().roleId === next.roleId ? [...retained, ...phoneOwner.retainedEditors()] : retained;
  };
  const routes = useWebNavigation({
    lifetime: client.lifetime, view, navigation, retainedEditors,
    hasUnsavedChanges: Boolean(navigation.hasUnsavedChanges || settings.dirty || settings.newModel),
    commit: next => {
      if (next.kind === "settings") setLastSettingsSection(next.settingsSection ?? "models");
      if ((next.tool === "phone" || next.mobilePage === "chat-phone")) phoneOwner.openRole(next.roleId); else phoneOwner.close();
      const configTarget = next.kind === "settings" && next.settingsSection === "plugins" ? next.pluginConfig : undefined;
      const retainedConfig = configTarget ? config.retainedEditors(configTarget) : [];
      for (const editor of config.getSnapshot().editors) if (!retainedConfig.includes(editor.identity)) config.closeTarget(editor.target);
      if (configTarget) config.openTarget(configTarget);
      const keepRole = next.kind === "role-detail" || next.kind === "role-assets" ? next.roleId : "";
      for (const roleId of new Set(accounts.getSnapshot().editors.map(item => item.account.role_id))) if (roleId !== keepRole) accounts.closeRole(roleId);
      if (next.kind === "role-detail" || next.kind === "role-assets") {
        if (!client.services.sessions.getSnapshot().roles.some(role => role.id === next.roleId)) { setView(initialView()); return; }
        editor.open(next.roleId);
        accounts.openRole(next.roleId);
        if (next.kind === "role-detail" && next.account) accounts.openAccountTarget(next.account);
        else accounts.closeSelection();
      }
      setView(next.kind === "role-create" ? { ...next, draftId: creation.targetId } : next);
      if (next.kind === "chat" && next.roleId && (next.roleId !== view.roleId || view.kind !== "chat") && client.status === "ready") void client.services.sessions.sync(next.roleId);
    },
    report: error => client.services.sessions.report(String(error), view.roleId),
  });
  const onboardingHost = useWebOnboardingHost(client, routes, snapshot.scope);
  const onboarding = useOnboardingController({ services: client.services, settings: settings.owner, host: onboardingHost,
    ready: client.status === "ready" && Boolean(snapshot.scope), lifetime: client.lifetime });
  const openConnection = () => { void navigation.request({ retainedEditors: [], commit: async () => { await androidRequest("openConnection", {}); } }).catch(error => host.reportError(String(error))); };
  useEffect(() => {
    const update = () => document.documentElement.style.setProperty("--client-height", (window.visualViewport?.height ?? window.innerHeight) + "px");
    update(); window.visualViewport?.addEventListener("resize", update);
    return () => window.visualViewport?.removeEventListener("resize", update);
  }, []);
  return <ClientApplicationProvider services={client.services}>
    <ClientHostProvider host={host}><SettingsControllerProvider controller={settings}>
      <ClientNavigationProvider navigation={navigation}>
        <HostActionConfirmation owner={instance.actions} />
        <PluginTrustDialog owner={trust} />
        <PluginPackageDialogs owner={packages} />
        <WebWorkspace client={client} view={view} routes={routes} editor={editor} creation={creation} assets={assets} exporting={exporting}
          settings={settings} access={access} instance={instance} diagnostics={diagnostics} catalog={catalog} packages={packages} config={config} trust={trust} rememberedSettingsSection={lastSettingsSection} onboarding={onboarding} accounts={accounts} tasksOwner={tasksOwner} phoneOwner={phoneOwner} retainedPhonePeers={retainedPhonePeers} retainedEditors={() => retainedEditors(view)} onOpenConnection={openConnection} />
        <RoleConfirmDialog open={Boolean(navigation.confirmation)} title="离开当前页面"
          description={`${navigation.confirmation?.label ?? ""}的未保存修改会被丢弃。${navigation.confirmation?.unknown ? "远端操作结果尚未确认，离开只放弃本地修改。" : ""}`} confirmLabel="放弃修改并离开"
          busy={navigation.confirmation?.busy} confirmDisabled={navigation.confirmation?.pending} onClose={navigation.cancelLeave}
          onConfirm={() => { void navigation.confirmLeave().catch(error => client.services.sessions.report(String(error), view.roleId)); }}>
          <ClientNotice tone="error" message={navigation.confirmation?.error ?? ""} />
        </RoleConfirmDialog>
      </ClientNavigationProvider>
    </SettingsControllerProvider></ClientHostProvider>
  </ClientApplicationProvider>;
}

function WebWorkspace({ client, view, routes, editor, creation, assets, exporting, settings, access, instance, diagnostics, catalog, packages, config, trust, rememberedSettingsSection, onboarding, accounts, tasksOwner, phoneOwner, retainedPhonePeers, retainedEditors, onOpenConnection }: {
  client: WebClient; view: WebViewState; routes: ReturnType<typeof useWebNavigation>;
  editor: ReturnType<typeof useRoleEditor>; creation: ReturnType<typeof useRoleCreation>;
  assets: ReturnType<typeof useRoleAssets>; exporting: ReturnType<typeof useRoleCardExport>;
  settings: ReturnType<typeof useSettingsPageController>;
  access: ReturnType<typeof useRemoteAccessController>;
  instance: ReturnType<typeof useInstanceController>;
  diagnostics: ReturnType<typeof useDiagnosticsController>;
  catalog: ReturnType<typeof usePluginCatalogController>;
  packages: ReturnType<typeof usePluginPackageController>;
  config: ReturnType<typeof usePluginConfigController>;
  trust: ReturnType<typeof usePluginTrustController>;
  rememberedSettingsSection: WebSettingsSection;
  onboarding: ReturnType<typeof useOnboardingController>;
  accounts: ReturnType<typeof useAccountsController>;
  tasksOwner: ReturnType<typeof useRoleTasksController>;
  phoneOwner: ReturnType<typeof usePhoneWorkspace>;
  retainedPhonePeers: () => readonly import("../navigation/ClientNavigation").ClientEditorIdentity[];
  retainedEditors: () => readonly import("../navigation/ClientNavigation").ClientEditorIdentity[];
  onOpenConnection(): void;
}) {
  const mobile = isMobileClient();
  const host = useClientHost();
  const latestView = useLatestRef(view);
  const activity = useWindowActivity();
  const tasks = useRoleTasks({ owner: tasksOwner, activeRoleId: view.roleId, bridgeReady: client.status === "ready", enabled: activity.visible && view.kind === "chat" && (view.tool === "tasks" || view.mobilePage === "chat-tasks") });
  const conversation = useClientConversation({ roleId: view.roleId, ready: client.status === "ready", visible: activity.visible && view.kind === "chat" });
  const snapshot = useClientSessionSnapshot(client.services.sessions);
  const chat = { ...client, ...conversation, roles: snapshot.roles, unreadCounts: snapshot.unreadCounts, roleId: view.roleId };
  const setError = (message: string) => client.services.sessions.report(message, view.roleId);
  const [readingPositions] = useState(() => new Map<string, ChatSessionScrollState>());
  // An authorization change invalidates saved positions, even if the new instance uses the same role ID.
  useLayoutEffect(() => () => readingPositions.clear(), [client.lifetime, readingPositions]);
  const endRef = useRef<HTMLDivElement | null>(null);
  const [name, setName] = useState("我的手机");
  const [pairing, setPairing] = useState(false);
  const [sharing, setSharing] = useState(false);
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
  const openSettings = () => { void routes.openView({ kind: "settings", roleId: "", imageKey: "", draftId: "", settingsSection: rememberedSettingsSection }); };
  const openRoleDetail = () => { void routes.openView({ kind: "role-detail", roleId: view.roleId, imageKey: "", draftId: "", ...(mobile ? { mobilePage: "role-overview" } : {}) }); };
  const backToChats = () => { void routes.openView({ ...webRoleListView(), mobilePage: "chats" }); };
  const selectSearchResult = (result: RoleSearchResult) => { void navigator.locate({ roleId: result.roleId, ...(result.matchedMessageId ? { messageId: result.matchedMessageId } : {}) }); };
  const statusPanel = <ChatStatusCore roleId={view.roleId} currentMood={currentMood} moodScope={view.roleId + "|" + conversation.session?.key}
            moodUpdatedAt={resolveCurrentMoodUpdatedAt(conversation.session, view.roleId)}
            moodIllustrationUrl={host.assetUrl(resolveMoodIllustration(moodSource))} roleSelfView={resolveCurrentThought(conversation.session, view.roleId)} />;
  const tasksPanel = <RoleTasksPanel key={view.roleId} tasks={tasks.tasks} cancellingTaskKey={tasks.cancellingTaskKey} unknownTaskKeys={tasks.unknownTaskKeys}
            error={tasks.error} notice={tasks.notice} onClearError={tasks.clearError} onCancel={tasks.cancel} />;
  function chatToolPage() {
    switch (view.mobilePage) {
      case "chat-search": return <MobileChatSearchPage onBack={routes.goBack} onSelect={selectSearchResult} />;
      case "chat-gallery": return <MobileChatToolPage title="聊天相册" onBack={routes.goBack}><MobileChatGallery entries={images} loading={media.loading} error={mediaError} onSelect={showImage} /></MobileChatToolPage>;
      case "chat-status": return <MobileChatToolPage title="当前状态" onBack={routes.goBack} scroll="content"><div className="mobile-chat-status-panel">{statusPanel}</div></MobileChatToolPage>;
      case "chat-tasks": return <MobileChatTasksPage key={view.roleId} tasks={tasks} onBack={routes.goBack} />;
      case "chat-phone": return <MobileChatPhonePage owner={phoneOwner} retainedEditors={retainedPhonePeers} onBack={routes.goBack} />;
    }
  }
  const mobilePairing = mobile && chat.status === "pairing";
  async function pair() {
    if (pairing) return;
    setPairing(true);
    try { await chat.pair(name); } finally { setPairing(false); }
  }

  return (
      <main className={cx("client-app bg-gradient-app text-ink", mobile && "mobile-client-app")}>
        {!mobilePairing && (client.authError || client.status === "offline") ? (
          <ClientNotice tone="error" message={client.authError || "连接已断开"}
            action={{ label: "重新连接", busy: client.status === "connecting", run: client.connect }} />
        ) : null}
        <ClientNotice tone="error" message={conversation.error || snapshot.errors[""] || navigationError || ""} />
        <ClientNotice tone="error" message={mediaError} action={mediaError ? { label: "重新读取图片", busy: media.loading, run: media.refresh } : undefined} />
        <ClientNotice tone="info" message={mediaNotice} />
        {mobilePairing ? (
          <MobilePairingPage host={location.host} hasTicket={Boolean(chat.pairToken)} name={name} busy={pairing} error={client.authError}
            onName={setName} onLogin={() => { void pair(); }} onChooseInstance={onOpenConnection} />
        ) : chat.status === "pairing" ? (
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
          <MobileWorkspace enabled={mobile} view={view} routes={routes} roles={chat.roles} unreadCounts={chat.unreadCounts}
            ready={client.status === "ready"} connecting={client.status === "connecting"}>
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
              {view.kind === "roles-list" && !mobile ? <nav className="client-toolbar flex items-center justify-end gap-2 border-b border-line-soft px-3 py-2">
                <button type="button" className={iconButtonClass} aria-label="搜索角色或消息" onClick={() => routes.openTool("search")}><MagnifyingGlass /></button>
                <button type="button" className={iconButtonClass} aria-label="打开设置" onClick={openSettings}><Gear /></button>
                <button type="button" className={iconButtonClass} aria-label="重新连接后端" onClick={() => void chat.connect()}><ArrowClockwise /></button>
              </nav> : null}
              {view.kind === "settings" ? <WebSettingsWorkspace controller={settings} access={access} instance={instance} diagnostics={diagnostics}
                catalog={catalog} packages={packages} config={config} trust={trust} configTarget={view.pluginConfig} selectedEntryRef={view.pluginEntryRef ?? null}
                onSelectEntry={entryRef => { if (entryRef) routes.openPluginEntry(entryRef); else routes.closePluginEntry(); }}
                onOpenConfig={async entry => {
                  const origin = latestView.current;
                  const target = await config.prepareCandidate(entry);
                  if (target) await routes.openView({ ...origin, settingsSection: "plugins", pluginConfig: target, pluginEntryRef: undefined }, () => latestView.current === origin);
                }}
                section={view.settingsSection ?? "models"} onSection={settingsSection => { void routes.openView({ ...view, mobilePage: undefined, settingsSection, pluginConfig: undefined, pluginEntryRef: undefined }); }}
                mobileHome={view.mobilePage === "settings-home"} onOpenConnection={onOpenConnection}
                onBack={mobile ? routes.goBack : backToRoles} /> : <WebRoleWorkspace view={view} routes={routes} ready={client.status === "ready"} editor={editor} creation={creation} assets={assets} exporting={exporting} accounts={accounts} retainedEditors={retainedEditors} />}
              {view.kind === "chat" ? mobile && view.mobilePage ? chatToolPage() : role ? (
                <MobileChatLayout enabled={mobile} role={role} sending={chat.sending} mood={currentMood}
                  onBack={backToChats} onDetails={openRoleDetail} onMenu={() => routes.openTool("menu")}
                  webToolbar={<nav className="client-toolbar flex items-center gap-2 border-b border-line-soft px-3 py-2">
                    <button type="button" className={iconButtonClass} aria-label="打开设置" onClick={openSettings}><Gear /></button>
                    <button type="button" className={iconButtonClass} aria-label="返回角色列表" onClick={backToRoles}><ArrowLeft /></button>
                    <button type="button" className={iconButtonClass} aria-label="搜索角色或消息" onClick={() => routes.openTool("search")}><MagnifyingGlass /></button>
                    <button type="button" className={iconButtonClass} aria-label="查看角色状态" onClick={() => routes.openTool("status")}><Smiley /></button>
                    <button type="button" className={iconButtonClass} aria-label="查看角色任务" onClick={() => routes.openTool("tasks")}><ListChecks /></button>
                    <button type="button" className={iconButtonClass} aria-label="打开角色手机" onClick={() => routes.openTool("phone")}><DeviceMobile /></button>
                    <span className="flex-1 text-ink-muted" role="status">{chat.status === "offline" ? "连接已断开" : chat.status === "connecting" ? "正在连接…" : media.loading ? "正在读取图片…" : ""}</span>
                    <button type="button" className={iconButtonClass} aria-label="查看聊天图片" disabled={!images.length}
                      onClick={() => showImage(image?.historyKey ?? images.at(-1)!.historyKey)}><Images /></button>
                  </nav>}>
                  <ChatSurface sessionScrollStates={mobile ? readingPositions : undefined}
                    onOpenRoleDetail={openRoleDetail}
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
                </MobileChatLayout>
              ) : <div className="grid h-full place-items-center text-ink-muted">选择一个角色</div> : null}
            </section>
          </div>
          </MobileWorkspace>
        )}
        {mobile ? <MobileChatMenu open={view.kind === "chat" && view.tool === "menu"} onClose={routes.closeTool} onTool={mobilePage => { void routes.openView({ kind: "chat", roleId: view.roleId, imageKey: "", draftId: "", mobilePage }); }}
          onDetails={openRoleDetail} onModels={() => { void routes.openView({ kind: "role-detail", roleId: view.roleId, imageKey: "", draftId: "", mobilePage: "role-model" }); }}
          imageCount={images.length} /> : null}
        <WebSearchDialog mobile={mobile} open={view.tool === "search"} onClose={routes.closeTool}
          onSelect={selectSearchResult} />
        <WebStatusDialog open={view.tool === "status"} onClose={routes.closeTool}>
          {statusPanel}
        </WebStatusDialog>
        <WebStatusDialog open={view.tool === "tasks"} title="角色任务" description="当前角色的任务" onClose={routes.closeTool}>
          {tasksPanel}
        </WebStatusDialog>
        <WebPhoneDialog open={view.tool === "phone"} owner={phoneOwner} retainedEditors={retainedPhonePeers} onClose={routes.closeTool} />
        <ChatImageLightbox
          open={Boolean(view.imageKey && image)} imagePath={image?.resourceId ?? ""}
          canGoToNext={media.canNext} canGoToPrevious={media.canPrevious}
          canLocateMessage={Boolean(image)} onClose={closeImage}
          onGoToNext={() => stepImage(1)} onGoToPrevious={() => stepImage(-1)}
          notice={mediaNotice}
          save={{ enabled: Boolean(image), busy: media.action === "saving", run: () => void media.save() }}
          share={hasAndroidHost() ? { enabled: Boolean(image), busy: sharing, run: () => {
            if (!image || sharing) return;
            setSharing(true);
            void client.files.openResource(image.resourceId).catch(error => setError(String(error))).finally(() => setSharing(false));
          }} : undefined}
          addToLibrary={{ enabled: Boolean(image) && media.action !== "unknown", busy: media.action === "saving", run: () => void media.add() }}
          onLocateMessage={() => { if (image) void navigator.locate({ roleId: view.roleId, messageId: image.messageId }); }}
        />
      </main>
  );
}
