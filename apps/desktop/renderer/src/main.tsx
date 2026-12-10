import { useRoleEditor } from "../../../client/src/roles/useRoleEditor";
import { useAccountsController } from "../../../client/src/accounts/useAccounts";
import { useRemoteAccessController } from "../../../client/src/access/useRemoteAccess";
import { DesktopAccessProvider } from "./settings/DesktopAccessContext";
import { DesktopInstanceProvider } from "./settings/DesktopInstanceContext";
import { useInstanceController } from "../../../client/src/instance/useInstance";
import { useDiagnosticsController } from "../../../client/src/diagnostics/useDiagnostics";
import { DesktopHostActionConfirmation } from "./settings/DesktopHostActionConfirmation";
import { useRoleTasksController } from "../../../client/src/tasks/useRoleTasks";
import { usePhoneWorkspace } from "../../../client/src/phone/usePhoneWorkspace";
import { useRoleCreation } from "../../../client/src/roles/useRoleCreation";
import { useRoleAssets } from "../../../client/src/roles/useRoleAssets";
import { useRoleCardExport } from "../../../client/src/roles/useRoleCardExport";
import { createDesktopRolePluginAdapter } from "./client/roles/desktopRolePluginAdapter";
import { useDesktopRoleActions } from "./client/roles/useDesktopRoleActions";
import { useRolePluginRefresh } from "./app/useRolePluginRefresh";
import {ClientHostProvider} from "../../../client/src/platform/ClientHost";
import {desktopClientHost, desktopResources} from "./client/desktopClientHost";
import { createChatMediaOwner } from "../../../client/src/chat/chatMediaOwner";
import { createChatContextOwner } from "../../../client/src/chat/chatContextOwner";
import { createMessageNavigator } from "../../../client/src/chat/messageNavigator";
import type { ChatMessageReference } from "../../../client/src/shared/types";
import { ClientApplicationProvider } from "../../../client/src/application/ClientApplication";
import { ClientNavigationProvider, useClientNavigation, type ClientEditorIdentity } from "../../../client/src/navigation/ClientNavigation";
import { createDesktopClientApi } from "./client/desktopClientApi";
import { DesktopPluginChatImageActions as PluginChatImageActions } from "./plugins/DesktopPluginChatImageActions";
import type React from "react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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
  viewKey,
} from "./app/appState";
import { useDesktopSessionState } from "./app/useDesktopSessionState";
import { useDesktopViewSynchronization } from "./app/useDesktopViewSynchronization";
import { useDesktopBridgeLifecycle } from "./app/useDesktopBridgeLifecycle";
import { useDesktopNotificationNavigation } from "./app/useDesktopNotificationNavigation";
import { useChatImageState } from "./app/useChatImageState";
import { useChatInteractions } from "./app/useChatInteractions";
import { useNavigationHistory } from "./app/useNavigationHistory";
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
import { DesktopErrorBoundary } from "./diagnostics/DesktopErrorBoundary";
import { registerRendererGlobalDiagnostics } from "./diagnostics/rendererGlobalDiagnostics";
// Registers every plugin's compiled-in settings.section/nav.page contributions
// into pluginUiRegistry before any component (nav rail, settings sidebar) reads it.
import "./plugins/pluginUiModules";
import { initializeRuntimePluginUi } from "./plugins/runtimePluginUiBootstrap";
import { PluginTrustHost } from "./plugins/PluginTrustHost";
import { usePluginCatalogController, usePluginTrustController } from "../../../client/src/plugins/usePluginCatalog";
import { DesktopPluginManagementProvider } from "./plugins/DesktopPluginManagementContext";
import { usePluginPackageController } from "../../../client/src/plugins/usePluginPackage";
import { usePluginConfigController } from "../../../client/src/plugins/usePluginConfig";
import type { ClientPluginCatalogEntry } from "../../../client/src/api/responses.generated";
import { prepareNativePluginConfig } from "./plugins/prepareNativePluginConfig";
import { DesktopPluginPackageDialogs } from "./plugins/DesktopPluginPackageDialogs";
import { closeRoleDetailWithTransition, openRoleDetailWithTransition } from "./roles/roleViewTransition";
import { type RoleWorkspaceSectionId } from "./roles/RoleWorkspaceSidebar";
import { type SettingsSectionId } from "./settings/SettingsSidebar";
import { useSettingsSubsectionMemory } from "./settings/useSettingsSubsectionMemory";
import { useSettingsPageController } from "../../../client/src/settings/useSettingsPageController";
import { pluginUiRegistry } from "./plugins/pluginUiRegistry";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { useLeftSidebarState } from "./shared/useLeftSidebarState";
import { useRightSidebarState } from "./shared/useRightSidebarState";
import type {
  AppMainView,
  RoleSearchResult,
} from "./shared/types";
import "./styles.css";
import "./shared/adv/adv.css";
import "./shared/mascot/mascot.css";
import "./onboarding/onboarding.css";
import { useOnboardingController } from "../../../client/src/onboarding/useOnboardingController";
import { useDesktopOnboardingHost } from "./client/onboarding/useDesktopOnboardingHost";
import { SettingsControllerProvider } from "../../../client/src/settings/SettingsContext";
import { PlainStartupWait, StartupSplash } from "./app/StartupSplash";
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
  const context = useMemo(() => createChatContextOwner({ request, sessions: clientSession }), [request, clientSession]);
  useEffect(() => { context.start(); return () => context.dispose(); }, [context]);
  const services = useMemo(() => ({ request, sessions: clientSession, subscribeEvents: clientSession.subscribeEvents, resources: desktopResources, context }), [request, clientSession, context]);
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
  const [chatImageLightboxOpen, setChatImageLightboxOpen] = useState(false);
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [windowVisible, setWindowVisible] = useState(true);
  const conversationEndRef = useRef<HTMLDivElement | null>(null);
  const openRoleRequestIdRef = useRef(0);
  const activeRoleIdRef = useLatestRef(activeRoleId);
  const healthRef = useLatestRef(health);
  const activeSessionRef = useLatestRef(activeSession);
  const mainViewRef = useLatestRef<AppMainView>(mainView);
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
  const { applyRoleSnapshot } = useRolePresentation({
    activeRoleIdRef,
    setActiveRoleId,
  });

  const {
    canGoBack,
    canGoForward,
    pluginConfigTarget,
    pluginEntryRef,
    buildNavigationEntry,
    replaceNavigationEntry,
    openChatView,
    openSettingsWorkspace,
    updateSettingsSubsection,
    openRoleWorkspace: openRoleWorkspaceRoute,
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
    openMessageRole,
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


  // Lets actions outside the chat tree (the plugins page relaunch) see running turns.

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


  const pendingDeleteRole = roles.find((role) => role.id === pendingDeleteRoleId) ?? null;

  const {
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
  } = buildDesktopViewModel({
    roles,
    activeRoleId,
    mainView,
    roleForm,
    activeSession,
    health,
    sendingSessions,
    cancellingSessions,
  });

  const mediaOwner = useMemo(() => createChatMediaOwner(services, desktopClientHost), [services]);
  const media = useSyncExternalStore(mediaOwner.subscribe, mediaOwner.getSnapshot, mediaOwner.getSnapshot);
  useEffect(() => { mediaOwner.start(); return () => mediaOwner.dispose(); }, [mediaOwner]);
  useEffect(() => { mediaOwner.activate(bridgeReady ? activeRoleId : ""); }, [mediaOwner, activeRoleId, bridgeReady, lifetime]);
  const currentMedia = media.scope === clientSnapshot.scope && media.roleId === activeRoleId && bridgeReady;
  const chatImageHistory = currentMedia ? media.entries : [];
  const selectedChatImageIndex = chatImageHistory.findIndex(entry => entry.historyKey === media.selectedKey);
  const selectedChatImageEntry = chatImageHistory[selectedChatImageIndex] ?? null;
  const resolvedChatImageRef = selectedChatImageEntry?.resourceId ?? "";
  const selectedChatImagePosition = selectedChatImageIndex + 1;
  const addingChatImageToAssetLibrary = media.action === "saving";
  const selectPreviousChatImage = () => mediaOwner.step(-1), selectNextChatImage = () => mediaOwner.step(1);
  const openChatImagePreview = ({ historyKey }: { historyKey: string }) => { mediaOwner.select(historyKey); chatLatestImageSidebar.open(); };
  const openSelectedChatImageLightbox = () => { if (selectedChatImageEntry) setChatImageLightboxOpen(true); };
  const closeSelectedChatImageLightbox = () => setChatImageLightboxOpen(false);
  const addSelectedChatImageToAssetLibrary = mediaOwner.add;
  const locateSelectedChatImageMessage = () => {
    if (!selectedChatImageEntry) return;
    setChatImageLightboxOpen(false);
    void messageNavigator.locate({ roleId: activeRoleId, messageId: selectedChatImageEntry.messageId });
  };
  useEffect(() => { setChatImageLightboxOpen(false); }, [activeRoleId, lifetime]);
  useEffect(() => { if (!resolvedChatImageRef) setChatImageLightboxOpen(false); }, [resolvedChatImageRef]);
  const { applyPluginImageUpdate } = useChatImageState({ updateCommittedActiveSession });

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
  } = useChatInteractions({
    activeRoleId,
    roles,
    activeSessionRef,
    mainViewRef,
    applyRoleSnapshot,
    openRoleWorkspace,
    openRole,
    feedback,
  });

  // Every navigation intent below that can leave the role editor goes through
  // `guardLeave`, so unsaved role edits are never dropped silently.
  const accounts = useAccountsController(services, bridgeReady);
  const accessOwner = useRemoteAccessController(services, bridgeReady);
  const instanceOwner = useInstanceController(services, bridgeReady);
  const diagnosticsOwner = useDiagnosticsController(services, desktopClientHost, instanceOwner);
  const pluginCatalog = usePluginCatalogController(services, bridgeReady);
  const pluginTrust = usePluginTrustController(services, pluginCatalog);
  const pluginPackages = usePluginPackageController(services, desktopClientHost, pluginCatalog);
  const pluginConfig = usePluginConfigController(services, pluginCatalog);
  const settingsIntent = useRef(0);
  const tasksOwner = useRoleTasksController(services);
  const phoneOwner = usePhoneWorkspace(services, bridgeReady);
  const [phoneTarget, setPhoneTarget] = useState({ roleId: "", lifetime });
  const phoneRoleId = phoneTarget.lifetime === lifetime ? phoneTarget.roleId : "";
  const setPhoneRoleId = (roleId: string) => setPhoneTarget({ roleId, lifetime });
  function openRoleWorkspace(...args: Parameters<typeof openRoleWorkspaceRoute>) {
    const next = args[0];
    if (next.kind === "role-detail" || next.kind === "role-assets") accounts.openRole(next.roleId);
    openRoleWorkspaceRoute(...args);
  }
  const editorSources = useMemo(() => [roleEditor.editorSource, roleCreation.editorSource, accounts.editorSource, phoneOwner.editorSource, accessOwner.editorSource, pluginPackages.editorSource, pluginConfig.editorSource], [roleEditor.editorSource, roleCreation.editorSource, accounts, phoneOwner, accessOwner, pluginPackages, pluginConfig]);
  const navigation = useClientNavigation({ lifetime, editorSources });
  const retainedPhonePeers = () => editorSources.filter(source => source !== phoneOwner.editorSource).flatMap(source => source.getSnapshot().map(editor => editor.identity));
  function togglePhone(): void {
    settingsIntent.current++;
    const closing = phoneRoleId === activeRoleId;
    void navigation.request({ retainedEditors: retainedPhonePeers(), commit() {
      if (closing) phoneOwner.close(); else phoneOwner.openRole(activeRoleId);
      setPhoneRoleId(closing ? "" : activeRoleId);
    } }).catch(error => feedback.error(String(error)));
  }
  const retainedRoleEditors = (roleId: string) => [
    ...(roleEditor.roleId === roleId ? roleEditor.editorSource.getSnapshot().map(item => item.identity) : []),
    ...accounts.retainedEditors(roleId),
  ];
  const retainedCreationEditors = () => roleCreation.editorSource.getSnapshot().map(item => item.identity);
  function guardLeave(commit: () => void | Promise<void>, retainedEditors: readonly ClientEditorIdentity[] = []): Promise<boolean> {
    settingsIntent.current++;
    return navigation.request({ retainedEditors, commit: async () => {
      phoneOwner.close(); setPhoneRoleId("");
      for (const roleId of new Set(accounts.getSnapshot().editors.filter(editor => !retainedEditors.includes(editor.identity)).map(editor => editor.account.role_id))) accounts.closeRole(roleId);
      for (const editor of pluginConfig.getSnapshot().editors) if (!retainedEditors.includes(editor.identity)) pluginConfig.closeTarget(editor.target);
      await commit();
    } }).catch(error => { feedback.error(String(error)); return false; });
  }
  async function openPluginConfig(entry: ClientPluginCatalogEntry): Promise<void> {
    const intent = ++settingsIntent.current;
    const target = await pluginConfig.prepareCandidate(entry);
    if (!target || intent !== settingsIntent.current) return;
    await guardLeave(() => {
      pluginConfig.openTarget(target);
      openSettingsWorkspace("plugins", { subsectionId: "list", pluginConfig: target });
    }, pluginConfig.retainedEditors(target));
  }
  async function selectPluginEntry(entryRef: string | null): Promise<void> {
    await guardLeave(() => updateSettingsSubsection("plugins", "list", null, entryRef), pluginPackages.retainedEditors());
  }
  async function requestSettings(section: SettingsSectionId = "models", subsection?: string, replace = false): Promise<void> {
    const intent = ++settingsIntent.current;
    try {
      const destination = subsection ?? settingsSubsectionMemory.resolve(section) ?? "";
      const target = section === "plugins" ? await prepareNativePluginConfig(destination, pluginCatalog, pluginConfig) : undefined;
      if (intent !== settingsIntent.current) return;
      const retained = target ? pluginConfig.retainedEditors(target) : section === "mobile-access" ? accessOwner.retainedEditors()
        : section === "plugins" && destination === "list" ? pluginPackages.retainedEditors() : [];
      await guardLeave(() => {
        if (target) pluginConfig.openTarget(target);
        if (replace) updateSettingsSubsection(section, destination, target ?? null);
        else openSettingsWorkspace(section, { subsectionId: destination, ...(target ? { pluginConfig: target } : {}) });
      }, retained);
    } catch (error) { feedback.error(String(error)); }
  }
  function navigateShellHistory(direction: "back" | "forward"): void {
    settingsIntent.current++;
    const target = peekHistory(direction);
    const targetView = target?.view;
    const intent = target ? {
      retainedEditors: targetView?.kind === "role-detail" || targetView?.kind === "role-assets" ? retainedRoleEditors(targetView.roleId)
        : targetView?.kind === "role-create" ? retainedCreationEditors()
          : targetView?.kind === "settings" && target.settingsSection === "mobile-access" ? accessOwner.retainedEditors()
            : targetView?.kind === "settings" && target.settingsSection === "plugins" ? target.pluginConfig ? pluginConfig.retainedEditors(target.pluginConfig)
              : target.settingsSubsection === "list" ? pluginPackages.retainedEditors() : [] : [],
      commit: () => {
        phoneOwner.close(); setPhoneRoleId("");
        const keepRoleId = targetView?.kind === "role-detail" || targetView?.kind === "role-assets" ? targetView.roleId : "";
        for (const roleId of new Set(accounts.getSnapshot().editors.map(editor => editor.account.role_id))) if (roleId !== keepRoleId) accounts.closeRole(roleId);
        if (keepRoleId) accounts.openRole(keepRoleId);
        const configTarget = targetView?.kind === "settings" && target.settingsSection === "plugins" ? target.pluginConfig : undefined;
        const retained = configTarget ? pluginConfig.retainedEditors(configTarget) : [];
        for (const editor of pluginConfig.getSnapshot().editors) if (!retained.includes(editor.identity)) pluginConfig.closeTarget(editor.target);
        if (configTarget) pluginConfig.openTarget(configTarget);
        return navigateHistory(direction, openRole);
      },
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


  // Navigating from the compact overlay drawer closes it, whatever the entry point was.
  const { dismissOverlay: dismissSidebarOverlay } = leftSidebar;
  const sidebarNavigationKey = `${viewKey(mainView)}|${activeRoleId}|${settingsSection}`;
  useEffect(() => {
    dismissSidebarOverlay();
  }, [dismissSidebarOverlay, sidebarNavigationKey]);

  const navigateMessageRole = useLatestRef(async (roleId: string, current: () => boolean) => {
    let opened = false;
    const allowed = await guardLeave(async () => {
      if (!current()) return;
      setShowSearchDialog(false); setSearchQuery("");
      opened = await openMessageRole(roleId, current, openChatView);
    });
    return allowed && opened && current();
  });
  const [messageNavigator] = useState(() => createMessageNavigator({ sessions: clientSession,
    navigate: (roleId, current) => navigateMessageRole.current(roleId, current) }));
  const messageNavigation = useSyncExternalStore(messageNavigator.subscribe, messageNavigator.getSnapshot, messageNavigator.getSnapshot);
  useEffect(() => { messageNavigator.reconcile(); }, [messageNavigator, clientSnapshot]);
  useEffect(() => { messageNavigator.observeRole(bridgeReady && mainView.kind === "chat" ? activeRoleId : ""); }, [messageNavigator, activeRoleId, mainView.kind, bridgeReady]);
  useEffect(() => () => messageNavigator.cancel(), [messageNavigator]);
  const highlightedMessageKey = messageNavigation.roleId === activeRoleId ? messageNavigation.highlightedMessageKey : "";
  const handleMessageNavigationTargetMounted: NonNullable<React.ComponentProps<typeof DesktopAppFrame>["onMessageNavigationTargetMounted"]> =
    (key, element, scroll) => messageNavigator.mounted(activeRoleId, key, element, scroll);
  function jumpToChatMessage(target: ChatMessageReference) {
    void messageNavigator.locate({ roleId: activeRoleId, ...target });
  }
  function selectSearchResult(result: RoleSearchResult) {
    void messageNavigator.locate({ roleId: result.roleId, ...(result.matchedMessageId ? { messageId: result.matchedMessageId } : {}) });
  }

  const settingsController = useSettingsPageController({
    services, lifetime, ready: bridgeReady,
    activate: mainView.kind === "role-detail" || mainView.kind === "settings"
      && pluginUiRegistry.getSettingsSection(settingsSection)?.kind === "editor",
  });
  const onboardingHost = useDesktopOnboardingHost({ scope: clientSnapshot.scope, lifetime, bridge: bridgeLifecycle, openRole });
  const onboarding = useOnboardingController({ services, settings: settingsController.owner, host: onboardingHost,
    ready: bridgeReady && Boolean(clientSnapshot.scope && onboardingHost.sessionId), lifetime });
  // Only a known step or a read error belongs in the guide while instance identification is asynchronous.
  const showOnboarding = onboarding.visible && Boolean(onboarding.progress || onboarding.error);
  const waitingForOnboarding = onboarding.visible && !showOnboarding;
  const waitingError = !bridgeReady ? clientSnapshot.errors[""] : undefined;
  // The bridge may answer before it identifies this instance and loads its first-run progress.
  let startupHealth = health;
  if (waitingForOnboarding && health === "online") startupHealth = waitingError ? "offline" : "connecting";
  const startupSplash = useStartupSplash(startupHealth, mascotEnabled && !showOnboarding);
  if (showOnboarding) {
    return <ClientApplicationProvider services={services}><SettingsControllerProvider controller={settingsController}><ClientNavigationProvider navigation={navigation}>
      <OnboardingPage roleCreation={roleCreation} controller={onboarding} settingsController={settingsController} windowMaximized={windowMaximized} />
    </ClientNavigationProvider></SettingsControllerProvider></ClientApplicationProvider>;
  }

  return (
    <ClientApplicationProvider services={services}><SettingsControllerProvider controller={settingsController}><ClientNavigationProvider navigation={navigation}><DesktopAccessProvider owner={accessOwner}><DesktopInstanceProvider owner={instanceOwner} diagnostics={diagnosticsOwner}><DesktopPluginManagementProvider owners={{ catalog: pluginCatalog, trust: pluginTrust, packages: pluginPackages, config: pluginConfig, configTarget: pluginConfigTarget, selectedEntryRef: pluginEntryRef, selectEntry: selectPluginEntry, openConfig: openPluginConfig }}>
      {waitingForOnboarding ? (
        !startupSplash.phase && <PlainStartupWait health={startupHealth} error={waitingError || bridgeError}
          windowMaximized={windowMaximized} onRestart={bridgeLifecycle.restartBridge} />
      ) : <>
      <DesktopAppFrame
        accountsOwner={accounts}
        tasksOwner={tasksOwner}
        phoneOwner={phoneOwner}
        phoneOpen={phoneRoleId === activeRoleId && Boolean(phoneRoleId)}
        retainedPhonePeers={retainedPhonePeers}
        onTogglePhone={togglePhone}
        onPhoneClosed={() => setPhoneRoleId("")}
        retainedRoleEditors={() => retainedRoleEditors(detailRoleId)}
        sidebarCollapsed={leftSidebar.collapsed}
        windowMaximized={windowMaximized}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        canRefreshSession={mainView.kind === "chat" && Boolean(activeRoleId)}
        onToggleSidebar={leftSidebar.toggle}
        onGoBack={() => navigateShellHistory("back")}
        onGoForward={() => navigateShellHistory("forward")}
        onRefreshSession={() => void clientSession.sync(activeRoleId)}
        onOpenSettings={() => requestSettings()}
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
        onChangeSettingsSubsection={(section, subsection) => { void requestSettings(section, subsection, true); }}
        onBackToChat={() => guardLeave(() => openChatView())}
        onOpenSettingsSection={(section) => requestSettings(section)}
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
        }, section === "role-create" ? retainedCreationEditors() : [])}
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
        chatToolsError={messageNavigation.error || (currentMedia ? media.error : "")}
        chatMediaNotice={currentMedia ? media.notice : ""} chatImagesLoading={currentMedia && media.loading}
        onRefreshChatImages={mediaOwner.refresh} onSaveChatImage={() => void mediaOwner.save()}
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
        onOpenRoleDetail={() => guardLeave(() => openRoleDetail(activeRoleId), retainedRoleEditors(activeRoleId))}
        onJumpToMessage={jumpToChatMessage}
        onBeginAttachmentDrag={beginAttachmentDrag}
        onCopyMessage={(content) => void copyChatMessage(content)}
        detailRole={detailRole}
        pendingRoleCardAction={pendingRoleCardAction}
        onOpenRoleManagementDetail={(roleId) => guardLeave(() => void openRoleDetailWithTransition(roleId, () => void openRoleDetail(roleId)), retainedRoleEditors(roleId))}
        onGoToRoleChat={(roleId) => guardLeave(() => {
          openChatView({ recordHistory: false });
          void openRole(roleId, null, { recordHistory: true });
        })}
        onImportRoleCard={() => guardLeave(() => {
          openRoleWorkspace({ kind: "role-create" });
          void roleCreation.previewRoleCard();
        }, retainedCreationEditors())}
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
        onOpenAssetsPage={() => guardLeave(() => openRoleAssets(detailRoleId), retainedRoleEditors(detailRoleId))}
        onRequestRoleTabChange={(_tab, commit) => guardLeave(commit, retainedRoleEditors(detailRoleId))}
        onOpenPluginSettings={(pluginId) => requestSettings("plugins", pluginId ?? undefined)}
        onRoleModelChanged={() => void loadRolesFromBridge()}
        onUpdateRoleForm={updateRoleForm}
        onResetRoleForm={roleEditor.reset}
        onSaveRole={() => void roleActions.saveRole()}
        savingRoleAssets={roleAssets.saving}
        selectedAvatarAsset={detailRole?.avatar ?? ""}
        selectedChatBackground={detailRole?.chat_background ?? ""}
        onBackToRoleDetail={() => guardLeave(() => openRoleWorkspace({ kind: "role-detail", roleId: detailRoleId }), retainedRoleEditors(detailRoleId))}
        onPickRoleAssets={(categoryId) => void roleAssets.pick(categoryId)}
        onUpdateRoleAssetOrganization={(categories, bindings, removedIllustrations) => roleAssets.organize(categories, bindings, removedIllustrations)}
        onRemoveRoleAsset={(path) => void roleAssets.remove(path)}
        onPluginRoleDataChanged={() => void refreshDetailRoleForPlugins()}
        onSaveRoleAssets={(nextSelection) => void roleAssets.select(nextSelection ?? {})}
        showSearchDialog={showSearchDialog}
        searchQuery={searchQuery}
        onCloseSearchDialog={() => {
          setShowSearchDialog(false);
          setSearchQuery("");
        }}
        onSelectSearchResult={selectSearchResult}
        onUpdateSearchQuery={setSearchQuery}
        pendingDeleteRole={pendingDeleteRole}
        deletingRole={Boolean(roleActions.deletingRoleId)}
        onCloseDeleteDialog={() => {
          if (roleActions.deletingRoleId) return;
          setPendingDeleteRoleId("");
        }}
        onConfirmDeleteRole={() => guardLeave(async () => { await roleActions.deleteRole(pendingDeleteRoleId); setPendingDeleteRoleId(""); })}
        canAddToAssetLibrary={Boolean(activeRoleId && resolvedChatImageRef) && media.action !== "unknown"}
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
        leavePending={navigation.confirmation?.pending ?? false}
        leaveUnknown={navigation.confirmation?.unknown ?? false}
        leaveError={navigation.confirmation?.error ?? ""}
        onConfirmLeave={() => { void navigation.confirmLeave().catch(error => feedback.error(String(error))); }}
        onCancelLeave={navigation.cancelLeave}
      />
      <PluginTrustHost ready={health === "online" && !startupSplash.phase} owner={pluginTrust} />
      <DesktopHostActionConfirmation />
      <DesktopPluginPackageDialogs />
      </>}
      {startupSplash.phase ? (
        <StartupSplash phase={startupSplash.phase} leaving={startupSplash.leaving} windowMaximized={windowMaximized} onRestart={bridgeLifecycle.restartBridge} />
      ) : null}
    </DesktopPluginManagementProvider></DesktopInstanceProvider></DesktopAccessProvider></ClientNavigationProvider></SettingsControllerProvider></ClientApplicationProvider>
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
