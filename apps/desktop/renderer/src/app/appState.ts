import type { SettingsSectionId } from "../settings/SettingsSidebar";
import type { SessionPayload } from "@yinfengwindy/shiori-sdk";
import type { AppMainView } from "../shared/types";
import type { PluginConfigTarget } from "../../../../client/src/plugins/pluginConfigController";

export const sidebarMinWidth = 220;
export const sidebarMaxWidth = 400;
export const sidebarDefaultWidth = 220;
export const sidebarCollapseThreshold = sidebarMinWidth / 2;
export const chatLatestImageSidebarMinWidth = 180;
export const chatLatestImageSidebarMaxWidth = 360;
export const chatLatestImageSidebarDefaultWidth = 200;
/** Mirrors `--duration-panel` in tokens.css; the host drops the sidebar transition classes shortly after this elapses. */
export const sidebarAnimationDurationMs = 260;
export const minRoleCardBusyMs = 600;

/** Keeps optimistic role-card actions visible long enough for the transition to be perceived. */
export async function waitForMinimumRoleCardBusy(startedAt: number): Promise<void> {
  const elapsed = Date.now() - startedAt;
  if (elapsed >= minRoleCardBusyMs) {
    return;
  }
  await new Promise((resolve) => window.setTimeout(resolve, minRoleCardBusyMs - elapsed));
}


export type NavigationEntry = {
  view: AppMainView;
  activeRoleId: string;
  settingsSection: SettingsSectionId;
  /**
   * The active subtab of `settingsSection` at the moment this entry was
   * recorded (issue #230 AC 4) — e.g. which plugin's config tab was open
   * inside 「插件」. Empty string for a section with no subtabs recorded
   * yet. Without this, back/forward could only restore which built-in
   * section was open, not which of its subtabs.
   */
  settingsSubsection: string;
  /** Exact public destination; configuration values and editor identities never enter history. */
  pluginConfig?: PluginConfigTarget;
  /** Exact catalog details destination, including explicitly unavailable old entries. */
  pluginEntryRef?: string;
};

export type WorkspaceFeedback = {
  tone: "success" | "error";
  message: string;
};


/** Clones a main-view value so history entries stay immutable. */
/** Stable string identity of a view (kind plus its role / page target), for change detection. */
export function viewKey(view: AppMainView): string {
  if (view.kind === "role-detail" || view.kind === "role-assets") return `${view.kind}:${view.roleId}`;
  if (view.kind === "plugin-page") return `${view.kind}:${view.pageId}`;
  return view.kind;
}

export function cloneView(view: AppMainView): AppMainView {
  if (view.kind === "role-detail") {
    return { kind: "role-detail", roleId: view.roleId };
  }
  if (view.kind === "role-assets") {
    return { kind: "role-assets", roleId: view.roleId };
  }
  if (view.kind === "plugin-page") {
    return { kind: "plugin-page", pageId: view.pageId };
  }
  return { kind: view.kind };
}

/** Checks whether two main-view values point at the same surface. */
export function viewsEqual(left: AppMainView, right: AppMainView): boolean {
  if (left.kind !== right.kind) {
    return false;
  }
  if (left.kind === "role-detail" && right.kind === "role-detail") {
    return left.roleId === right.roleId;
  }
  if (left.kind === "role-assets" && right.kind === "role-assets") {
    return left.roleId === right.roleId;
  }
  if (left.kind === "plugin-page" && right.kind === "plugin-page") {
    return left.pageId === right.pageId;
  }
  return true;
}

/** Checks whether two history entries should be treated as the same navigation target. */
export function navigationEntriesEqual(left: NavigationEntry, right: NavigationEntry): boolean {
  return (
    viewsEqual(left.view, right.view)
    && left.activeRoleId === right.activeRoleId
    && left.settingsSection === right.settingsSection
    && left.settingsSubsection === right.settingsSubsection
    && left.pluginConfig?.epoch === right.pluginConfig?.epoch
    && left.pluginConfig?.candidateRef === right.pluginConfig?.candidateRef
    && left.pluginConfig?.schemaRevision === right.pluginConfig?.schemaRevision
    && left.pluginEntryRef === right.pluginEntryRef
  );
}

export { createEmptyRoleForm, createEmptyNewRoleForm } from "../../../../client/src/roles/roleFormState";

/** Resolves the desktop role id for a session payload. */
export function getRoleIdFromSession(session: SessionPayload): string {
  const metadataRoleId = String(session.metadata.role_id ?? "").trim();
  if (metadataRoleId) {
    return metadataRoleId;
  }
  return session.key.startsWith("role:") ? session.key.slice(5) : "";
}

/** Identifies assistant proactive pushes so unread dots only count those messages. */
export function isProactiveAssistantMessage(session: SessionPayload): boolean {
  const lastMessage = session.messages[session.messages.length - 1];
  if (!lastMessage || lastMessage.role !== "assistant") {
    return false;
  }
  return Boolean(lastMessage.metadata?.proactive);
}
