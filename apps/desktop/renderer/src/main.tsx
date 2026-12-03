import { useRoleEditor } from "../../../client/src/roles/useRoleEditor";
import { useRoleCreation } from "../../../client/src/roles/useRoleCreation";
import { useRoleAssets } from "../../../client/src/roles/useRoleAssets";
import { useRoleCardExport } from "../../../client/src/roles/useRoleCardExport";
import { createDesktopRolePluginAdapter } from "./client/roles/desktopRolePluginAdapter";
import { useDesktopRoleActions } from "./client/roles/useDesktopRoleActions";
import { useRolePluginRefresh } from "./app/useRolePluginRefresh";
import {ClientHostProvider} from "../../../client/src/platform/ClientHost";
import {desktopClientHost, desktopResources} from "./client/desktopClientHost";
import { ClientApplicationProvider } from "../../../client/src/application/ClientApplication";
import { ClientNavigationProvider, useClientNavigation } from "../../../client/src/navigation/ClientNavigation";
import { createDesktopClientApi } from "./client/desktopClientApi";
import { DesktopPluginChatImageActions as PluginChatImageActions } from "./plugins/DesktopPluginChatImageActions";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import { DesktopAppFrame } from "./app/DesktopAppFrame";
import {
  chatLatestImageSidebarDefaultWidth,
  chatLatestImageSidebarMaxWidth,
  chatLatestImageSidebarMinWidth,
  sidebarAnimationDurationMs,
  sidebarCollapseThreshold,
  sidebarDefaultWidth,
  sidebarMaxWidth,
  sidebarMinWidth,
  type PendingMessageNavigation,
  viewKey,
} from "./app/appState";
import { useDesktopSessionState } from "./app/useDesktopSessionState";
import { useDesktopViewSynchronization } from "./app/useDesktopViewSynchronization";
import { useDesktopBridgeLifecycle } from "./app/useDesktopBridgeLifecycle";
import { useDesktopNotificationNavigation } from "./app/useDesktopNotificationNavigation";
import { useDesktopUiEffects } from "./app/useDesktopUiEffects";
import { useChatImageState } from "./app/useChatImageState";
import { useChatInteractions } from "./app/useChatInteractions";
import { useNavigationHistory } from "./app/useNavigationHistory";
import { useRoleSearch } from "./app/roleSearch";
import { navigateToRoleSearchResult } from "./app/roleSearchNavigation";
import { buildDesktopViewModel } from "./app/desktopSelectors";
import { useRolePresentation } from "./app/useRolePresentation";
import { useSharedChatSession } from "./app/useSharedChatSession";
import { useClientSessionSnapshot } from "../../../client/src/session/useClientSessionSnapshot";
import { requestChatModelMenu } from "./chat/chatModelMenuRequests";
import { chatSendFailureAction, chatSendFailurePersona, type ChatSendFailure } from "./chat/chatSendFailure";
import { openChatRole } from "./chat/chatRoleSwitchTransition";
import { mascotFeedback as feedback } from "./shared/mascot/mascotFeedback";
import { FeedbackToaster } from "./shared/feedback/FeedbackToaster";
import { TooltipProvider } from "./shared/ui/Tooltip";
import type { ChatMessageNavigationScroller } from "./chat/useChatScrollController";
import { DesktopErrorBoundary } from "./diagnostics/DesktopErrorBoundary";
import { registerRendererGlobalDiagnostics } from "./diagnostics/rendererGlobalDiagnostics";
// Registers every plugin's compiled-in settings.section/nav.page contributions
// into pluginUiRegistry before any component (nav rail, settings sidebar) reads it.
import "./plugins/pluginUiModules";
import { initializeRuntimePluginUi } from "./plugins/runtimePluginUiBootstrap";
import { PluginTrustHost } from "./plugins/PluginTrustHost";
import { closeRoleDetailWithTransition, openRoleDetailWithTransition } from "./roles/roleViewTransition";
import { type RoleWorkspaceSectionId } from "./roles/RoleWorkspaceSidebar";
import { type SettingsSectionId } from "./settings/SettingsSidebar";
import { useSettingsSubsectionMemory } from "./settings/useSettingsSubsectionMemory";
import { useSettingsPageController } from "../../../client/src/settings/useSettingsPageController";
import { pluginUiRegistry } from "./plugins/pluginUiRegistry";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { setInFlightChatTurns } from "./shared/chatTurnActivity";
import { useLeftSidebarState } from "./shared/useLeftSidebarState";
import { useRightSidebarState } from "./shared/useRightSidebarState";
import type {
  AppMainView,
  RoleSearchResult,
  SessionImageHistoryMessage,
} from "./shared/types";
import "./styles.css";
import "./shared/adv/adv.css";
import "./shared/mascot/mascot.css";
import "./onboarding/onboarding.css";
import { useOnboardingController } from "../../../client/src/onboarding/useOnboardingController";
import { useDesktopOnboardingHost } from "./client/onboarding/useDesktopOnboardingHost";
import { SettingsControllerProvider } from "../../../client/src/settings/SettingsContext";
import { StartupSplash } from "./app/StartupSplash";
import { useStartupSplash } from "./app/useStartupSplash";
import { useMascotEnabled } from "./shared/mascot/useMascotEnabled";
import { OnboardingPage } from "./onboarding/OnboardingPage";

function App(): React.ReactElement {
  const [health, setHealth] = useState("connecting");
  const mascotEnabled = useMascotEnabled();
  const [bridgeError, setBridgeError] = useState("");
  const [activeRoleId, setActiveRoleId] = useState("");
  const [request] = useState(() => createDesktopClientApi().request);
  const clientSession = useSharedChatSession({ request, reportSendFailure });
  const services = useMemo(() => ({ request, sessions: clientSession, subscribeEvents: clientSession.subscribeEvents, resources: desktopResources }), [request, clientSession]);
  const clientSnapshot = useClientSessionSnapshot(clientSession);
  const { roles, unreadCounts } = clientSnapshot;
  const activeSession = clientSnapshot.sessions[activeRoleId] ?? null;
  const sendingSessions = Object.fromEntries(Object.keys(clientSnapshot.turns).map(roleId => [`role:${roleId}`, roleId]));
  const cancellingSessions = Object.fromEntries(Object.entries(clientSnapshot.turns)
    .filter(([, turn]) => turn.cancelling).map(([roleId]) => [`role:${roleId}`, roleId]));
  const lifetime = `${clientSnapshot.scope}:${desktopResources.generation}`;
  const plugins = useMemo(() => createDesktopRolePluginAdapter(services), [services]);
  const roleEditor = useRoleEditor({ services, lifetime, plugins });
  const roleCreation = useRoleCreation({ services, host: desktopClientHost, lifetime });
  const roleAssets = useRoleAssets({ services, host: desktopClientHost, editor: roleEditor });
  const roleCardExport = useRoleCardExport({ services, host: desktopClientHost, lifetime });
  const roleForm = roleEditor.draft;
  const updateRoleForm = roleEditor.updateForm;
  const refreshDetailRoleForPlugins = useRolePluginRefresh({ editor: roleEditor, services, reportError: feedback.error });
  const [showSearchDialog, setShowSearchDialog] = useState(false);
  const [pendingDeleteRoleId, setPendingDeleteRoleId] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [pendingMessageNavigation, setPendingMessageNavigation] = useState<PendingMessageNavigation | null>(null);
  const [highlightedMessageKey, setHighlightedMessageKey] = useState("");
  const [mainView, setMainView] = useState<AppMainView>({ kind: "chat" });
  const leftSidebar = useLeftSidebarState({
    minWidth: sidebarMinWidth,
    maxWidth: sidebarMaxWidth,
    defaultWidth: sidebarDefaultWidth,
    collapseThreshold: sidebarCollapseThreshold,
    animationDurationMs: sidebarAnimationDurationMs,
  });
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>("models");
  // The last active subtab per settings section id (issue #230 AC 4), lifted
  // here alongside `settingsSection` so it survives a section swap that
  // would otherwise unmount SettingsPage's own internal state; owned by
  // useSettingsSubsectionMemory (see its doc comment), not raw state here,
  // so navigation history and SettingsPage share one resolve/remember
  // implementation instead of each reaching into the record separately.
  const settingsSubsectionMemory = useSettingsSubsectionMemory();
  const chatLatestImageSidebar = useRightSidebarState({
    minWidth: chatLatestImageSidebarMinWidth,
    maxWidth: chatLatestImageSidebarMaxWidth,
    defaultWidth: chatLatestImageSidebarDefaultWidth,
    animationDurationMs: sidebarAnimationDurationMs,
    defaultCollapsed: true,
  });
  const [selectedChatImageKey, setSelectedChatImageKey] = useState("");
  const [imageHistoryMessages, setImageHistoryMessages] = useState<SessionImageHistoryMessage[]>([]);
  const [chatImageLightboxOpen, setChatImageLightboxOpen] = useState(false);
  const [addingChatImageToAssetLibrary, setAddingChatImageToAssetLibrary] = useState(false);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [windowVisible, setWindowVisible] = useState(true);
  const conversationEndRef = useRef<HTMLDivElement | null>(null);
  const openRoleRequestIdRef = useRef(0);
  const activeRoleIdRef = useLatestRef(activeRoleId);
  const healthRef = useLatestRef(health);
  const activeSessionRef = useLatestRef(activeSession);
  const pendingMessageNavigationRef = useLatestRef(pendingMessageNavigation);
  const mainViewRef = useLatestRef<AppMainView>(mainView);
  const imageHistorySessionKeyRef = useRef("");
  const activeSessionKeyForImages = activeSession?.key ?? "";
  const activeSessionUpdatedAtForImages = activeSession?.updated_at ?? "";
  const lastNonSettingsViewRef = useDesktopViewSynchronization({
    mainView,
  });

  const roleWorkspaceViewActive =
    mainView.kind === "roles-list"
    || mainView.kind === "role-create"
    || mainView.kind === "role-detail"
    || mainView.kind === "role-assets";
  const roleWorkspaceSection: RoleWorkspaceSectionId =
    mainView.kind === "role-create"
      ? "role-create"
      : mainView.kind === "role-assets"
        ? "role-assets"
        : mainView.kind === "role-detail"
        ? "role-detail"
        : "roles-list";
  function queueMessageNavigation(roleId: string, messageKey: string): void {
    const nextMessageKey = messageKey.trim();
    if (!roleId || !nextMessageKey) {
      return;
    }
    setPendingMessageNavigation({ roleId, messageKey: nextMessageKey });
    setHighlightedMessageKey(nextMessageKey);
  }

  function clearMessageNavigation(target?: { roleId: string; messageKey: string }): void {
    const current = pendingMessageNavigationRef.current;
    if (
      target
      && (!current || current.roleId !== target.roleId || current.messageKey !== target.messageKey)
    ) {
      return;
    }
    setPendingMessageNavigation(null);
    setHighlightedMessageKey("");
  }

  const handleMessageNavigationTargetMounted = useCallback((
    messageKey: string,
    target: HTMLElement,
    scrollToMessage: ChatMessageNavigationScroller,
  ): void => {
    const current = pendingMessageNavigationRef.current;
    if (
      !current
      || current.roleId !== activeRoleIdRef.current
      || current.messageKey !== messageKey
    ) {
      return;
    }
    scrollToMessage(target, () => {
      const latest = pendingMessageNavigationRef.current;
      if (
        !latest
        || latest.roleId !== activeRoleIdRef.current
        || latest.messageKey !== messageKey
      ) {
        return;
      }
      setPendingMessageNavigation(null);
      setHighlightedMessageKey("");
    });
  }, [activeRoleIdRef, pendingMessageNavigationRef, setHighlightedMessageKey, setPendingMessageNavigation]);

  const { applyRoleSnapshot } = useRolePresentation({
    activeRoleIdRef,
    setActiveRoleId,
  });

  const {
    canGoBack,
    canGoForward,
    buildNavigationEntry,
    replaceNavigationEntry,
    openChatView,
    openSettingsWorkspace,
    updateSettingsSubsection,
    openRoleWorkspace,
    openPluginPage,
    navigateHistory,
    peekHistory,
    pushNavigationEntry,
  } = useNavigationHistory({
    mainView,
    settingsSection,
    settingsSubsectionMemory,
    activeRoleIdRef,
    lastNonSettingsViewRef,
    roles,
    setSettingsSection,
    revealSidebar: leftSidebar.reveal,
    openRoleEditor: roleEditor.open,
    setMainView,
    applyRoleSnapshot,
  });

  function reportSendFailure(failure: ChatSendFailure): void {
    feedback.error(failure.message, {
      detail: typeof failure.details?.detail === "string" ? failure.details.detail : undefined,
      action: chatSendFailureAction(failure, {
        chooseRoleModel: requestChatModelMenu,
        openModelSettings: () => guardLeave(() => openSettingsWorkspace("models")),
      }),
      persona: chatSendFailurePersona(failure),
    });
  }

  const {
    loadRolesFromBridge,
    openRole,
    loadMessagesAround,
    updateCommittedActiveSession,
    receiveChatEvent,
    resetSharedChat,
    connectSharedChat,
  } = useDesktopSessionState({
    store: clientSession,
    setActiveRoleId,
    feedback,
    applyRoleSnapshot,
    buildNavigationEntry,
    pushNavigationEntry,
    replaceNavigationEntry,
    activeRoleIdRef,
    mainViewRef,
    openRoleRequestIdRef,
  });

  useEffect(() => {
    const sessionKey = activeSessionKeyForImages;
    if (!sessionKey) {
      setImageHistoryMessages([]);
      imageHistorySessionKeyRef.current = "";
      return;
    }
    const sessionChanged = imageHistorySessionKeyRef.current !== sessionKey;
    imageHistorySessionKeyRef.current = sessionKey;
    // Do not expose the previous role's media while the new index is loading.
    if (sessionChanged) setImageHistoryMessages([]);
    let cancelled = false;
    void window.miraDesktop.invoke({
      method: "session.imageHistory",
      payload: { session_key: sessionKey },
    }).then((response) => {
      if (cancelled || response.error) return;
      if (response.payload.session_key !== sessionKey) return;
      const messages = response.payload.messages;
      if (!Array.isArray(messages)) return;
      setImageHistoryMessages(messages.filter((message): message is SessionImageHistoryMessage => (
        Boolean(message) && typeof message === "object"
        && typeof (message as { id?: unknown }).id === "string"
        && typeof (message as { seq?: unknown }).seq === "number"
        && Array.isArray((message as { media?: unknown }).media)
      )));
    });
    return () => {
      cancelled = true;
    };
  }, [activeSessionKeyForImages, activeSessionUpdatedAtForImages]);

  // Lets actions outside the chat tree (the plugins page relaunch) see running turns.
  useEffect(() => setInFlightChatTurns(Object.keys(clientSnapshot.turns).length), [clientSnapshot.turns]);

  const bridgeLifecycle = useDesktopBridgeLifecycle({
    receiveChatEvent,
    resetSharedChat,
    connectSharedChat,
    activeRoleId,
    setActiveRoleId,
    setHealth,
    setBridgeError,
    feedback,
    healthRef,
    setWindowMaximized,
    setWindowVisible,
    activeRoleIdRef,
    loadRolesFromBridge,
    openRole,
    buildNavigationEntry,
    pushNavigationEntry,
  });

  const { searchingSessions, searchResults, getMessageKey } = useRoleSearch({
    roles,
    showSearchDialog,
    searchQuery,
  });

  const pendingDeleteRole = roles.find((role) => role.id === pendingDeleteRoleId) ?? null;

  const {
    activeRole,
    detailRoleId,
    detailRole,
    bridgeReady,
    previewAvatar,
    currentMood,
    moodIllustrationUrl,
    moodUpdatedAt,
    roleSelfView,
    visibleIllustrationUrl,
    activeSessionKey,
    headerTitle,
    chatImageHistory,
    resolvedChatImageRef,
    selectedChatImageIndex,
    selectedChatImageEntry,
    latestChatGeneratedImageKey,
    selectedChatImagePosition,
  } = buildDesktopViewModel({
    roles,
    activeRoleId,
    mainView,
    roleForm,
    activeSession,
    imageHistoryMessages,
    selectedChatImageKey,
    health,
    sendingSessions,
    cancellingSessions,
  });

  const {
    openChatImagePreview,
    openSelectedChatImageLightbox,
    closeSelectedChatImageLightbox,
    locateSelectedChatImageMessage,
    addSelectedChatImageToAssetLibrary,
    applyPluginImageUpdate,
    selectPreviousChatImage,
    selectNextChatImage,
  } = useChatImageState({
    activeRoleId,
    activeRole,
    activeSessionKey,
    setSelectedChatImageKey,
    chatImageLightboxOpen,
    setChatImageLightboxOpen,
    setAddingChatImageToAssetLibrary,
    resolvedChatImageRef,
    selectedChatImageIndex,
    selectedChatImageEntry,
    chatImageHistory,
    latestChatGeneratedImageKey,
    openChatLatestImageSidebar: chatLatestImageSidebar.open,
    loadRolesFromBridge,
    updateCommittedActiveSession,
    loadMessagesAround,
    queueMessageNavigation,
    feedback,
  });

  const roleActions = useDesktopRoleActions({ services, editor: roleEditor, creation: roleCreation, lifetime,
    openCreated: async role => {
      openRoleWorkspace({ kind: "role-detail", roleId: role.id });
      if (!await openRole(role.id, role, { recordHistory: false })) throw new Error("会话未就绪");
    },
    afterDelete: roleId => {
      const current = mainViewRef.current, selected = activeRoleIdRef.current === roleId;
      if (selected) { setActiveRoleId(""); activeRoleIdRef.current = ""; }
      if (current.kind === "roles-list" || (current.kind === "chat" && selected)
        || ((current.kind === "role-detail" || current.kind === "role-assets") && current.roleId === roleId)) {
        openRoleWorkspace({ kind: "roles-list" }, { recordHistory: false });
        replaceNavigationEntry(buildNavigationEntry({ kind: "roles-list" }));
      }
    },
  });
  const pendingRoleCardAction = roleActions.deletingRoleId ? { roleId: roleActions.deletingRoleId, action: "delete" as const }
    : roleCreation.creating ? { roleId: roleCreation.targetId, action: "create" as const } : null;
  const {
    openRoleDetail,
    openRoleAssets,
    beginAttachmentDrag,
    copyChatMessage,
    jumpToChatMessage,
  } = useChatInteractions({
    activeRoleId,
    roles,
    activeSessionRef,
    mainViewRef,
    applyRoleSnapshot,
    openRoleWorkspace,
    openRole,
    feedback,
    setHighlightedMessageKey,
  });

  // Every navigation intent below that can leave the role editor goes through
  // `guardLeave`, so unsaved role edits are never dropped silently.
  const navigation = useClientNavigation({
    lifetime,
    editor: mainView.kind === "role-create" ? roleCreation.navigationEditor
      : mainView.kind === "role-detail" || mainView.kind === "role-assets" ? roleEditor.navigationEditor : null,
  });
  function guardLeave(commit: () => void | Promise<void>, nextDraftKey: string | null = null): void {
    void navigation.request({ nextDraftKey, commit }).catch(error => feedback.error(String(error)));
  }
  function navigateShellHistory(direction: "back" | "forward"): void {
    const target = peekHistory(direction);
    const targetView = target?.view;
    const intent = target ? {
      nextDraftKey: targetView?.kind === "role-detail" || targetView?.kind === "role-assets" ? `role:${targetView.roleId}:edit`
        : targetView?.kind === "role-create" ? roleCreation.navigationEditor.key : null,
      commit: () => navigateHistory(direction, openRole),
    } : null;
    const action = direction === "back" ? navigation.requestBack(intent) : intent ? navigation.request(intent) : Promise.resolve(false);
    void action.catch(error => feedback.error(String(error)));
  }
  useDesktopNotificationNavigation({
    ready: bridgeLifecycle.ready && health === "online",
    guardNavigation: guardLeave,
    openChatView,
    openRole,
    feedback,
  });

  useDesktopUiEffects({
    pendingMessageNavigation,
    setHighlightedMessageKey,
    highlightedMessageKey,
  });

  // Navigating from the compact overlay drawer closes it, whatever the entry point was.
  const { dismissOverlay: dismissSidebarOverlay } = leftSidebar;
  const sidebarNavigationKey = `${viewKey(mainView)}|${activeRoleId}|${settingsSection}`;
  useEffect(() => {
    dismissSidebarOverlay();
  }, [dismissSidebarOverlay, sidebarNavigationKey]);

  function selectSearchResult(result: RoleSearchResult): void {
    setShowSearchDialog(false);
    setSearchQuery("");
    const messageKey = result.matchedField === "message"
      ? getMessageKey(result.matchedMessageId)
      : "";
    void navigateToRoleSearchResult({
      result,
      messageKey,
      openChatView,
      isSearchResultSessionActive: (roleId, sessionKey) => (
        activeRoleIdRef.current === roleId && activeSessionRef.current?.key === sessionKey
      ),
      queueMessageNavigation,
      clearMessageNavigation,
      openRole: (roleId, options) => openRole(roleId, null, options),
      loadMessagesAround,
    });
  }

  const settingsController = useSettingsPageController({
    services, lifetime, ready: bridgeReady,
    activate: mainView.kind === "role-detail" || mainView.kind === "settings"
      && pluginUiRegistry.getSettingsSection(settingsSection)?.kind === "editor",
  });
  const onboardingHost = useDesktopOnboardingHost({ scope: clientSnapshot.scope, lifetime, bridge: bridgeLifecycle, openRole });
  const onboarding = useOnboardingController({ services, settings: settingsController.owner, host: onboardingHost,
    ready: bridgeReady && Boolean(clientSnapshot.scope && onboardingHost.sessionId), lifetime });
  // The startup splash is the workspace's; the first-run guide has its own scene.
  const startupSplash = useStartupSplash(health, mascotEnabled && !onboarding.visible);
  if (onboarding.visible) {
    return <ClientApplicationProvider services={services}><SettingsControllerProvider controller={settingsController}><ClientNavigationProvider navigation={navigation}>
      <OnboardingPage roleCreation={roleCreation} controller={onboarding} settingsController={settingsController} windowMaximized={windowMaximized} />
    </ClientNavigationProvider></SettingsControllerProvider></ClientApplicationProvider>;
  }

  return (
    <ClientApplicationProvider services={services}><SettingsControllerProvider controller={settingsController}><ClientNavigationProvider navigation={navigation}>
      <DesktopAppFrame
        sidebarCollapsed={leftSidebar.collapsed}
        windowMaximized={windowMaximized}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        canRefreshSession={mainView.kind === "chat" && Boolean(activeRoleId)}
        onToggleSidebar={leftSidebar.toggle}
        onGoBack={() => navigateShellHistory("back")}
        onGoForward={() => navigateShellHistory("forward")}
        onRefreshSession={() => void clientSession.sync(activeRoleId)}
        onOpenSettings={() => guardLeave(() => openSettingsWorkspace())}
        shellResizing={leftSidebar.resizing || chatLatestImageSidebar.resizing}
        sidebarState={{
          collapsed: leftSidebar.collapsed,
          compact: leftSidebar.compact,
          width: leftSidebar.width,
          animating: leftSidebar.animating,
          resizing: leftSidebar.resizing,
          onBeginResize: leftSidebar.beginResize,
          onDismissOverlay: dismissSidebarOverlay,
        }}
        mainView={mainView}
        settingsSection={settingsSection}
        settingsController={settingsController}
        activeSettingsSubsections={settingsSubsectionMemory.activeSubsections}
        onChangeSettingsSubsection={updateSettingsSubsection}
        onBackToChat={() => guardLeave(() => openChatView())}
        onOpenSettingsSection={(section) => guardLeave(() => openSettingsWorkspace(section))}
        roleCardExport={roleCardExport}
        roleError={roleEditor.error || roleAssets.error || roleCreation.error}
        creationStatus={roleCreation.status}
        onReconcileCreation={() => void roleActions.createRole(true)}
        roleWorkspaceViewActive={roleWorkspaceViewActive}
        roleWorkspaceSection={roleWorkspaceSection}
        onOpenRoleWorkspaceSection={(section) => guardLeave(() => {
          if (section === "role-create") {
            openRoleWorkspace({ kind: "role-create" });
            return;
          }
          openRoleWorkspace({ kind: "roles-list" });
        }, section === "role-create" ? roleCreation.navigationEditor.key : null)}
        roles={roles}
        activeRoleId={activeRoleId}
        unreadCounts={unreadCounts}
        bridgeReady={bridgeReady}
        onOpenSearch={() => setShowSearchDialog(true)}
        onOpenRolesWorkspace={() => guardLeave(() => openRoleWorkspace({ kind: "roles-list" }))}
        onOpenPluginPage={(pageId) => guardLeave(() => openPluginPage(pageId))}
        onOpenRole={(roleId) => guardLeave(() => void openChatRole({
          roleId,
          activeRoleId,
          chatShown: mainView.kind === "chat",
          open: () => void openRole(roleId, null, { recordHistory: true }),
        }))}
        health={health}
        bridgeError={bridgeError}
        onRestartBridge={bridgeLifecycle.restartBridge}
        activeSession={activeSession}
        chatLatestImagePath={resolvedChatImageRef}
        chatLatestImagePosition={selectedChatImagePosition}
        chatLatestImageSidebar={chatLatestImageSidebar}
        chatLatestImageSidebarCount={chatImageHistory.length}
        currentMood={currentMood}
        moodIllustrationUrl={moodIllustrationUrl}
        moodUpdatedAt={moodUpdatedAt}
        roleSelfView={roleSelfView}
        conversationEndRef={conversationEndRef}
        headerTitle={headerTitle}
        highlightedMessageKey={highlightedMessageKey}
        onMessageNavigationTargetMounted={handleMessageNavigationTargetMounted}
        visibleIllustrationUrl={visibleIllustrationUrl}
        windowVisible={windowVisible}
        onGoToNextChatImage={selectNextChatImage}
        onGoToPreviousChatImage={selectPreviousChatImage}
        onOpenChatImageLightbox={openSelectedChatImageLightbox}
        onOpenChatImagePreview={openChatImagePreview}
        onOpenRoleDetail={() => guardLeave(() => openRoleDetail(activeRoleId), `role:${activeRoleId}:edit`)}
        onJumpToMessage={jumpToChatMessage}
        onBeginAttachmentDrag={beginAttachmentDrag}
        onCopyMessage={(content) => void copyChatMessage(content)}
        detailRole={detailRole}
        pendingRoleCardAction={pendingRoleCardAction}
        onOpenRoleManagementDetail={(roleId) => guardLeave(() => void openRoleDetailWithTransition(roleId, () => void openRoleDetail(roleId)), `role:${roleId}:edit`)}
        onGoToRoleChat={(roleId) => guardLeave(() => {
          openChatView({ recordHistory: false });
          void openRole(roleId, null, { recordHistory: true });
        })}
        onImportRoleCard={() => guardLeave(() => {
          openRoleWorkspace({ kind: "role-create" });
          void roleCreation.previewRoleCard();
        }, roleCreation.navigationEditor.key)}
        onRequestDeleteRole={setPendingDeleteRoleId}
        creating={roleCreation.creating || roleCreation.preparing || roleCreation.status !== "editing"}
        newRoleForm={roleCreation.form}
        onBackToRoleList={() => guardLeave(() => void closeRoleDetailWithTransition(detailRoleId, () => openRoleWorkspace({ kind: "roles-list" })))}
        onCreateNewRole={() => void roleActions.createRole()}
        onResetNewRoleForm={() => void roleCreation.reset().catch(error => feedback.error(String(error)))}
        onPickNewRoleAvatar={() => void roleCreation.pickAvatar()}
        onClearNewRoleAvatar={() => void roleCreation.clearAvatar().catch(error => feedback.error(String(error)))}
        onUpdateNewRoleForm={roleCreation.updateForm}
        roleCardImport={roleCreation.imported}
        onPreviewRoleCard={() => void roleCreation.previewRoleCard()}
        onCancelRoleCardImport={() => void roleCreation.cancelRoleCardImport().catch(error => feedback.error(String(error)))}
        detailRoleId={detailRoleId}
        previewAvatar={previewAvatar}
        roleForm={roleForm}
        roleFormDirty={roleEditor.dirty}
        savingRole={roleEditor.saving}
        onOpenAssetsPage={() => guardLeave(() => openRoleAssets(detailRoleId), `role:${detailRoleId}:edit`)}
        onOpenPluginSettings={(pluginId) => guardLeave(() => openSettingsWorkspace("plugins", { subsectionId: pluginId ?? undefined }))}
        onRoleModelChanged={() => void loadRolesFromBridge()}
        onUpdateRoleForm={updateRoleForm}
        onResetRoleForm={roleEditor.reset}
        onSaveRole={() => void roleActions.saveRole()}
        savingRoleAssets={roleAssets.saving}
        selectedAvatarAsset={detailRole?.avatar ?? ""}
        selectedChatBackground={detailRole?.chat_background ?? ""}
        onBackToRoleDetail={() => guardLeave(() => openRoleWorkspace({ kind: "role-detail", roleId: detailRoleId }), `role:${detailRoleId}:edit`)}
        onPickRoleAssets={(categoryId) => void roleAssets.pick(categoryId)}
        onUpdateRoleAssetOrganization={(categories, bindings, removedIllustrations) => roleAssets.organize(categories, bindings, removedIllustrations)}
        onRemoveRoleAsset={(path) => void roleAssets.remove(path)}
        onPluginRoleDataChanged={() => void refreshDetailRoleForPlugins()}
        onSaveRoleAssets={(nextSelection) => void roleAssets.select(nextSelection ?? {})}
        showSearchDialog={showSearchDialog}
        searchQuery={searchQuery}
        searchingSessions={searchingSessions}
        searchResults={searchResults}
        onCloseSearchDialog={() => {
          setShowSearchDialog(false);
          setSearchQuery("");
        }}
        onSelectSearchResult={(result) => guardLeave(() => selectSearchResult(result))}
        onUpdateSearchQuery={setSearchQuery}
        pendingDeleteRole={pendingDeleteRole}
        deletingRole={Boolean(roleActions.deletingRoleId)}
        onCloseDeleteDialog={() => {
          if (roleActions.deletingRoleId) return;
          setPendingDeleteRoleId("");
        }}
        onConfirmDeleteRole={() => guardLeave(async () => { await roleActions.deleteRole(pendingDeleteRoleId); setPendingDeleteRoleId(""); })}
        canAddToAssetLibrary={Boolean(activeRoleId && resolvedChatImageRef)}
        canGoToNextLightboxImage={selectedChatImageIndex >= 0 && selectedChatImageIndex < chatImageHistory.length - 1}
        canGoToPreviousLightboxImage={selectedChatImageIndex > 0}
        chatImageActions={selectedChatImageEntry ? <PluginChatImageActions
          target={{ ...selectedChatImageEntry, sessionKey: activeSessionKey }}
          onSessionUpdate={applyPluginImageUpdate} onError={feedback.error} onNotice={feedback.success}
        /> : null}
        canLocateLightboxMessage={Boolean(activeRoleId && selectedChatImageEntry?.messageId)}
        addingChatImageToAssetLibrary={addingChatImageToAssetLibrary}
        chatImageLightboxOpen={chatImageLightboxOpen}
        onAddSelectedChatImageToAssetLibrary={() => void addSelectedChatImageToAssetLibrary()}
        onCloseSelectedChatImageLightbox={closeSelectedChatImageLightbox}
        onLocateSelectedChatImageMessage={locateSelectedChatImageMessage}
        leaveConfirmOpen={Boolean(navigation.confirmation)}
        leaveRoleName={navigation.confirmation?.label ?? ""}
        leaveBusy={navigation.confirmation?.busy ?? false}
        leaveError={navigation.confirmation?.error ?? ""}
        onConfirmLeave={() => { void navigation.confirmLeave().catch(error => feedback.error(String(error))); }}
        onCancelLeave={navigation.cancelLeave}
      />
      {startupSplash.phase ? (
        <StartupSplash phase={startupSplash.phase} leaving={startupSplash.leaving} windowMaximized={windowMaximized} onRestart={bridgeLifecycle.restartBridge} />
      ) : null}
      <PluginTrustHost ready={health === "online" && !startupSplash.phase} />
    </ClientNavigationProvider></SettingsControllerProvider></ClientApplicationProvider>
  );
}

registerRendererGlobalDiagnostics();

initializeRuntimePluginUi();
createRoot(document.getElementById("root") as HTMLElement).render(
  <DesktopErrorBoundary>
    {/* reducedMotion="user": every motion/react animation drops its transforms when the OS asks for reduced motion. */}
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <ClientHostProvider host={desktopClientHost}><App /></ClientHostProvider>
      </TooltipProvider>
      {/* Outside App so every branch (onboarding, workspace, full-screen plugin pages) shares one outlet. */}
      <FeedbackToaster />
    </MotionConfig>
  </DesktopErrorBoundary>,
);
