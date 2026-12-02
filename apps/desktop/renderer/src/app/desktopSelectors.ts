import {
  collectChatImageHistory,
  collectChatImageHistoryFromMessages,
  findChatImageHistoryEntry,
  findChatImageHistoryIndex,
  mergeChatImageHistory,
  resolveChatImageSelectionKey,
} from "../chat/chatImageHistory";
import { resolveChatHeaderTitle, resolveVisibleChatSessionKey } from "../chat/chatHeaderState";
import { resolveCurrentMood, resolveCurrentMoodUpdatedAt, resolveCurrentThought, resolveMoodIllustration } from "../roles/roleMoodSelectors";
import { desktopClientHost } from "../client/desktopClientHost";
import type { ClientRole as RoleRecord } from "../../../../client/src/api/responses.generated";
import type { SessionPayload } from "@yinfengwindy/shiori-sdk";
import type { AppMainView, RoleFormState } from "../shared/types";

type BuildDesktopViewModelArgs = {
  roles: RoleRecord[];
  activeRoleId: string;
  mainView: AppMainView;
  roleForm: RoleFormState;
  activeIllustration: string;
  activeSession: SessionPayload | null;
  imageHistoryMessages?: Parameters<typeof collectChatImageHistoryFromMessages>[0];
  selectedChatImageKey: string;
  health: string;
  sendingSessions: Record<string, string>;
  cancellingSessions: Record<string, string>;
};

/** Builds the derived desktop view model from persisted app state. */
export function buildDesktopViewModel({
  roles,
  activeRoleId,
  mainView,
  roleForm,
  activeIllustration,
  activeSession,
  imageHistoryMessages,
  selectedChatImageKey,
  health,
  sendingSessions,
  cancellingSessions,
}: BuildDesktopViewModelArgs) {
  const activeRole = roles.find((role) => role.id === activeRoleId) ?? null;
  const detailRoleId = (mainView.kind === "role-detail" || mainView.kind === "role-assets") ? mainView.roleId : activeRoleId;
  const detailRole = roles.find((role) => role.id === detailRoleId) ?? null;
  const bridgeReady = health === "online";

  const previewAvatar = roleForm.avatarSource || detailRole?.avatar_resource?.id || null;
  const previewIllustrations = roleForm.illustrationSources.length
    ? roleForm.illustrationSources
    : (detailRole?.illustration_resources ?? []).filter(item => !roleForm.removedIllustrations.includes(item.asset_key)).map(item => item.resource.id);
  const currentMood = resolveCurrentMood({
    activeSession,
    detailRole,
    roleForm,
    useRoleForm: mainView.kind === "role-detail",
  });
  const moodIllustration = resolveMoodIllustration({
    activeSession,
    detailRole,
    roleForm,
    useRoleForm: mainView.kind === "role-detail",
  });
  const moodIllustrationUrl = moodIllustration ? desktopClientHost.assetUrl(moodIllustration) : "";
  const moodUpdatedAt = resolveCurrentMoodUpdatedAt(activeSession, detailRole?.id);
  const roleChatBackground = detailRole?.chat_background_resource?.id ?? "";
  const visibleIllustration = activeIllustration || roleChatBackground;
  const visibleIllustrationUrl = visibleIllustration ? desktopClientHost.assetUrl(visibleIllustration) : "";
  const chatBackgroundUrl = visibleIllustrationUrl;
  const activeSessionKey = activeSession?.key ?? "";
  const visibleChatSessionKey = resolveVisibleChatSessionKey(activeRoleId, activeSessionKey);
  const isVisibleChatSending = Boolean(visibleChatSessionKey && sendingSessions[visibleChatSessionKey]);
  const isVisibleChatCancelling = Boolean(visibleChatSessionKey && cancellingSessions[visibleChatSessionKey]);
  const headerTitle = resolveChatHeaderTitle(activeRole?.name ?? null);
  const chatImageHistory = imageHistoryMessages
    ? mergeChatImageHistory(imageHistoryMessages, activeSession?.messages ?? [])
    : collectChatImageHistory(activeSession);
  const resolvedSelectedChatImageKey = resolveChatImageSelectionKey(chatImageHistory, selectedChatImageKey);
  const selectedChatImageIndex = findChatImageHistoryIndex(chatImageHistory, resolvedSelectedChatImageKey);
  const selectedChatImageEntry = findChatImageHistoryEntry(chatImageHistory, resolvedSelectedChatImageKey);
  const resolvedChatImageRef = selectedChatImageEntry?.resourceId ?? "";
  const latestChatGeneratedImageKey = chatImageHistory[chatImageHistory.length - 1]?.historyKey ?? "";
  const selectedChatImagePosition = selectedChatImageIndex >= 0 ? selectedChatImageIndex + 1 : 0;
  // Affection, relationship tags and loneliness belong to the affection plugin,
  // which reads them through its own RPC; only the core's own thought is here.
  const roleSelfView = resolveCurrentThought(activeSession, activeRoleId);

  return {
    activeRole,
    detailRoleId,
    detailRole,
    bridgeReady,
    previewAvatar,
    previewIllustrations,
    currentMood,
    moodIllustration,
    moodIllustrationUrl,
    moodUpdatedAt,
    roleChatBackground,
    visibleIllustrationUrl,
    chatBackgroundUrl,
    activeSessionKey,
    visibleChatSessionKey,
    isVisibleChatSending,
    isVisibleChatCancelling,
    headerTitle,
    chatImageHistory,
    resolvedChatImageRef,
    selectedChatImageIndex,
    selectedChatImageEntry,
    latestChatGeneratedImageKey,
    selectedChatImagePosition,
    roleSelfView,
  };
}
