import type React from "react";
import type { RoleRecord, SessionPayload } from "@yinfengwindy/shiori-sdk";
import type { createClientSessionStore } from "../../../../client/src/session/clientSessionStore";
import type { FeedbackReporter } from "../shared/feedback/feedbackStore";
import type { AppMainView } from "../shared/types";
import type { NavigationEntry } from "./appState";
import type { SettingsSectionId } from "../settings/SettingsSidebar";

/** Shell navigation and presentation callbacks; business state belongs to the client store. */
export type DesktopSessionStateArgs = {
  store: ReturnType<typeof createClientSessionStore>;
  setActiveRoleId: React.Dispatch<React.SetStateAction<string>>;
  feedback: FeedbackReporter;
  setSelectedAvatarAsset: React.Dispatch<React.SetStateAction<string>>;
  setSelectedChatBackground: React.Dispatch<React.SetStateAction<string>>;
  setActiveIllustration: React.Dispatch<React.SetStateAction<string>>;
  applyRoleSnapshot: (role: RoleRecord, sessionOverride?: SessionPayload | null) => void;
  buildNavigationEntry: (view: AppMainView, roleId?: string, section?: SettingsSectionId) => NavigationEntry;
  pushNavigationEntry: (entry: NavigationEntry) => void;
  replaceNavigationEntry: (entry: NavigationEntry) => void;
  activeRoleIdRef: React.MutableRefObject<string>;
  mainViewRef: React.MutableRefObject<AppMainView>;
  openRoleRequestIdRef: React.MutableRefObject<number>;
};
