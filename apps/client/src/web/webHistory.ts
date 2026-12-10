import type { ClientNavigation } from "../navigation/ClientNavigation";
import type { ClientEditorIdentity } from "../navigation/clientLeaveGuard";
import { isRecord } from "../shared/isRecord";
import type { AccountTarget } from "../accounts/accountsController";
import type { RoleDetailTabId } from "../roles/RoleDetailTabs";
import type { PluginConfigTarget } from "../plugins/pluginConfigController";

/** The browser shell's currently implemented destinations. */
export type WebSettingsSection = "models" | "advanced" | "appearance" | "identities" | "access" | "about" | "plugins";
/** Mobile presentation destinations share the same business route and editors. */
const chatPages = ["chat-search", "chat-gallery", "chat-status", "chat-tasks", "chat-phone"] as const;
/** Full-page tools opened from the current mobile conversation. */
export type MobileChatPage = typeof chatPages[number];
export type MobilePage = MobileChatPage | "chats" | "settings-home" | "role-overview" | "role-model";
/** Route identity contains only the selected settings section, never its editor data. */
export type WebViewState = { kind: "roles-list" | "chat" | "role-create" | "role-detail" | "role-assets" | "settings"; roleId: string; imageKey: string; draftId: string; tool?: "search" | "status" | "tasks" | "phone" | "menu"; mobilePage?: MobilePage; account?: AccountTarget; roleTab?: RoleDetailTabId; settingsSection?: WebSettingsSection; pluginConfig?: PluginConfigTarget; pluginEntryRef?: string };
function mobilePageFor(kind: WebViewState["kind"], value: unknown): value is MobilePage {
  return kind === "roles-list" && value === "chats" || kind === "settings" && value === "settings-home"
    || kind === "chat" && chatPages.some(page => page === value)
    || kind === "role-detail" && (value === "role-overview" || value === "role-model");
}
function isSettingsSection(value: unknown): value is WebSettingsSection {
  return value === "models" || value === "advanced" || value === "appearance" || value === "identities" || value === "access" || value === "about" || value === "plugins";
}
function pluginTarget(value: unknown): value is PluginConfigTarget {
  return isRecord(value) && typeof value.epoch === "string" && Boolean(value.epoch.trim())
    && typeof value.candidateRef === "string" && Boolean(value.candidateRef.trim())
    && typeof value.schemaRevision === "string" && Boolean(value.schemaRevision.trim());
}
/** The root route carries no hidden role or upload target. */
export function webRoleListView(): WebViewState { return { kind: "roles-list", roleId: "", imageKey: "", draftId: "" }; }
type Entry = WebViewState & { owner: "shiori-client"; lifetime: string; index: number; overlayToken: string };
type Transaction = { phase: "restoring" | "checking" | "replaying" | "closing"; target: Entry };

/** History contains destinations only, never owner objects, drafts or account secrets. */
function destination(view: WebViewState): WebViewState {
  return { kind: view.kind, roleId: view.roleId, imageKey: view.imageKey, draftId: view.draftId,
    ...(view.tool ? { tool: view.tool } : {}),
    ...(mobilePageFor(view.kind, view.mobilePage) ? { mobilePage: view.mobilePage } : {}),
    ...(view.kind === "settings" && view.settingsSection ? { settingsSection: view.settingsSection } : {}),
    ...(view.kind === "settings" && view.settingsSection === "plugins" ? view.pluginConfig
      ? { pluginConfig: { epoch: view.pluginConfig.epoch, candidateRef: view.pluginConfig.candidateRef, schemaRevision: view.pluginConfig.schemaRevision } }
      : view.pluginEntryRef ? { pluginEntryRef: view.pluginEntryRef } : {} : {}),
    ...(view.kind === "role-detail" && view.roleId ? {
      ...(view.roleTab ? { roleTab: view.roleTab } : {}),
      ...(view.account ? { account: { accountId: view.account.accountId, version: view.account.version } } : {}),
    } : {}),
  };
}
function withDestination(base: Entry, view: WebViewState): Entry {
  return { owner: base.owner, lifetime: base.lifetime, index: base.index, overlayToken: base.overlayToken, ...destination(view) };
}

function entry(value: unknown, lifetime: string): Entry | null {
  if (!isRecord(value) || value.owner !== "shiori-client" || value.lifetime !== lifetime
    || typeof value.index !== "number" || !Number.isSafeInteger(value.index) || value.index < 0
    || (value.kind !== "roles-list" && value.kind !== "chat" && value.kind !== "role-create" && value.kind !== "role-detail" && value.kind !== "role-assets" && value.kind !== "settings")
    || (value.tool !== undefined && value.tool !== "search" && value.tool !== "status" && value.tool !== "tasks" && value.tool !== "phone" && value.tool !== "menu")
    || (value.tool === "menu" && value.kind !== "chat")
    || (value.mobilePage !== undefined && !mobilePageFor(value.kind, value.mobilePage))
    || (value.settingsSection !== undefined && (value.kind !== "settings" || !isSettingsSection(value.settingsSection)))
    || (value.pluginConfig !== undefined && (value.kind !== "settings" || value.settingsSection !== "plugins" || !pluginTarget(value.pluginConfig)))
    || (value.pluginEntryRef !== undefined && (value.kind !== "settings" || value.settingsSection !== "plugins" || value.pluginConfig !== undefined || typeof value.pluginEntryRef !== "string" || !value.pluginEntryRef.trim()))
    || (value.roleTab !== undefined && (value.kind !== "role-detail" || !value.roleId || typeof value.roleTab !== "string" || !["profile", "memory", "affection", "capabilities", "accounts"].includes(value.roleTab)))
    || (value.account !== undefined && (value.kind !== "role-detail" || !value.roleId || !isRecord(value.account)
      || typeof value.account.accountId !== "string" || !value.account.accountId.trim() || typeof value.account.version !== "string" || !value.account.version.trim()))
    || typeof value.draftId !== "string" || typeof value.roleId !== "string" || typeof value.imageKey !== "string" || typeof value.overlayToken !== "string") return null;
  const roleTab = value.roleTab === "profile" || value.roleTab === "memory" || value.roleTab === "affection" || value.roleTab === "capabilities" || value.roleTab === "accounts" ? value.roleTab : undefined;
  const account = isRecord(value.account) && typeof value.account.accountId === "string" && typeof value.account.version === "string" ? { accountId: value.account.accountId, version: value.account.version } : undefined;
  return { owner: "shiori-client", lifetime, index: value.index, ...destination({ kind: value.kind, draftId: value.draftId, roleId: value.roleId, imageKey: value.imageKey,
    ...(value.tool ? { tool: value.tool } : {}), ...(roleTab ? { roleTab } : {}), ...(account ? { account } : {}),
    ...(mobilePageFor(value.kind, value.mobilePage) ? { mobilePage: value.mobilePage } : {}),
    ...(isSettingsSection(value.settingsSection) ? { settingsSection: value.settingsSection } : {}),
    ...(pluginTarget(value.pluginConfig) ? { pluginConfig: value.pluginConfig } : {}),
    ...(typeof value.pluginEntryRef === "string" ? { pluginEntryRef: value.pluginEntryRef } : {}),
  }), overlayToken: value.overlayToken };
}

/** Browser history transactions; shared navigation remains the only leave/overlay authority. */
export function createWebHistory(options: {
  lifetime: string;
  isCurrent(): boolean;
  history: Pick<History, "state" | "pushState" | "replaceState" | "go" | "back">;
  url(): string;
  navigation(): Pick<ClientNavigation, "request" | "requestBack" | "overlays">;
  view(): WebViewState;
  /** Resolve exact retained identities from live root owners, never history data. */
  retainedEditors(view: WebViewState): readonly ClientEditorIdentity[];
  commit(view: WebViewState): void;
  report(error: unknown): void;
}) {
  const { history, lifetime } = options;
  let current: Entry = { owner: "shiori-client", lifetime, index: 0, ...destination(options.view()), overlayToken: "" };
  const entries = new Map<number, Entry>([[0, current]]);
  const rootView: WebViewState = current.mobilePage === "chats" ? { ...webRoleListView(), mobilePage: "chats" } : webRoleListView();
  let transaction: Transaction | null = null;
  let nextOverlay: WebViewState | null = null;
  let disposed = false, restoringOverlay = false, interruptConfirmation = false, resettingOverlays = false;
  const live = () => !disposed && options.isCurrent();
  history.replaceState(current, "", options.url());
  function replace(next: Entry) {
    current = next; entries.set(next.index, next); history.replaceState(next, "", options.url());
  }
  function push(next: Entry) {
    for (const index of entries.keys()) if (index > current.index) entries.delete(index);
    current = next; entries.set(next.index, next); history.pushState(next, "", options.url());
  }
  function apply(target: Entry) {
    const tokens = options.navigation().overlays.getSnapshot();
    const token = tokens.includes(target.overlayToken) ? target.overlayToken : "";
    restoringOverlay = Boolean((target.imageKey || target.tool || target.account || target.pluginEntryRef) && !token);
    current = { ...withDestination(target, target), overlayToken: token };
    entries.set(current.index, current);
    history.replaceState(current, "", options.url());
    options.commit(destination(target));
  }
  function fail(error: unknown) { transaction = null; nextOverlay = null; if (live()) options.report(error); }
  async function permitPop(work: Transaction) {
    if (!live() || transaction !== work) return;
    work.phase = "checking";
    if (options.navigation().overlays.getSnapshot().length) {
      // Restore first, then dismiss exactly one overlay. Its unregister drives
      // the corresponding one-entry traversal, never another page navigation.
      transaction = null;
      await options.navigation().requestBack(null);
      return;
    }
    const allowed = await options.navigation().request({ retainedEditors: options.retainedEditors(work.target), commit: () => {
      if (!live() || transaction !== work) return;
      work.phase = "replaying";
      history.go(work.target.index - current.index);
    } });
    if (!allowed && transaction === work) transaction = null;
  }
  function pop(value: unknown) {
    if (!live()) return;
    const target = entry(value, lifetime);
    if (!target) {
      // Entries belonging to another authorization can never revive its route.
      // A foreign entry at the root is the browser's normal exit path.
      if (current.index > 0) {
        transaction = null;
        resettingOverlays = options.navigation().overlays.getSnapshot().length > 0;
        nextOverlay = null;
        const reset = { ...withDestination(current, rootView), index: 0, overlayToken: "" };
        apply(reset);
      }
      return;
    }
    const work = transaction;
    if (work?.phase === "restoring" || work?.phase === "checking") {
      if (target.index !== current.index) {
        interruptConfirmation = work.phase === "checking";
        history.go(current.index - target.index); return;
      }
      if (work.phase === "restoring") void permitPop(work).catch(fail);
      else if (interruptConfirmation) {
        interruptConfirmation = false;
        void options.navigation().requestBack(null).catch(fail);
      }
      return;
    }
    if (work?.phase === "replaying" || work?.phase === "closing") {
      if (target.index !== work.target.index) { history.go(work.target.index - target.index); return; }
      transaction = null;
      apply(work.target);
      // A menu selection closes its old overlay first. Mount the destination
      // only after that traversal, so it receives its own Back entry.
      if (nextOverlay) { const next = nextOverlay; nextOverlay = null; options.commit(next); }
      return;
    }
    if (target.index === current.index) return;
    transaction = { phase: "restoring", target };
    history.go(current.index - target.index);
  }
  function overlaysChanged() {
    if (!live()) return;
    const tokens = options.navigation().overlays.getSnapshot();
    if (transaction) {
      if (transaction.phase === "closing") {
        // One committed action may remove both its confirmation and account
        // overlay. The existing traversal must follow the surviving stack.
        const top = tokens.at(-1) ?? "";
        const previous = [...entries.values()].filter(item => item.index < current.index && item.overlayToken === top).at(-1);
        if (previous) transaction.target = { ...withDestination(previous, options.view()), overlayToken: top };
      }
      return;
    }
    if (resettingOverlays) { if (!tokens.length) resettingOverlays = false; return; }
    const top = tokens.at(-1) ?? "";
    if (top === current.overlayToken) return;
    if (current.overlayToken && !tokens.includes(current.overlayToken)) {
      const previous = [...entries.values()].filter(item => item.index < current.index && item.overlayToken === top).at(-1);
      if (previous) {
        transaction = { phase: "closing", target: { ...withDestination(previous, options.view()), overlayToken: top } };
        history.go(previous.index - current.index);
      } else replace({ ...withDestination(current, options.view()), overlayToken: top });
      return;
    }
    if (top) {
      const next = { ...withDestination(current, options.view()), overlayToken: top };
      if (restoringOverlay) { restoringOverlay = false; replace(next); }
      else push({ ...next, index: current.index + 1 });
    }
  }
  const unsubscribe = options.navigation().overlays.subscribe(overlaysChanged);
  async function openView(view: WebViewState, isCurrent: () => boolean = () => true) {
    if (transaction || !live() || !isCurrent()) return false;
    let committed = false;
    const allowed = await options.navigation().request({ retainedEditors: options.retainedEditors(view), commit: () => {
      if (!live() || !isCurrent()) return;
      const next = { ...withDestination(current, view), overlayToken: "" };
      // Locating a message from a mobile tool returns to the existing conversation,
      // including when the gallery lightbox is one entry above that tool.
      if (current.kind === "chat" && current.mobilePage && view.kind === "chat" && !view.mobilePage && view.roleId === current.roleId) {
        const origin = entries.get(current.index - (current.imageKey ? 2 : 1));
        if (origin?.kind === "chat" && origin.roleId === view.roleId && !origin.mobilePage && !origin.overlayToken) {
          transaction = { phase: "replaying", target: origin };
          history.go(origin.index - current.index);
          committed = true;
          return;
        }
      }
      // A drawer selection takes its transient entry, leaving the conversation directly beneath it.
      const fromMenu = current.tool === "menu" && Boolean(current.overlayToken);
      if (fromMenu || (current.kind === "chat" && view.kind === "chat" && !view.mobilePage)) replace(next);
      else push({ ...next, index: current.index + 1 });
      options.commit(destination(view));
      committed = true;
    } });
    return allowed && committed;
  }
  const openRole = (roleId: string, isCurrent?: () => boolean) => openView(roleId ? { kind: "chat", roleId, imageKey: "", draftId: "" } : webRoleListView(), isCurrent);
  function updateImage(imageKey: string) {
    if (!live() || transaction) return;
    options.commit({ ...options.view(), imageKey });
    // The overlay registration owns adding/removing its history entry. Changing
    // the selected image inside that same overlay only replaces its snapshot.
    if (imageKey && current.imageKey && current.overlayToken) replace({ ...current, imageKey });
  }
  return {
    pop,
    openRole,
    openView,
    openPluginEntry(pluginEntryRef: string) {
      const view = options.view();
      if (!live() || transaction || view.kind !== "settings" || view.settingsSection !== "plugins") return;
      const next: WebViewState = { ...view, pluginEntryRef, pluginConfig: undefined };
      void options.navigation().request({ retainedEditors: options.retainedEditors(next), commit() {
        if (!live() || transaction) return;
        options.commit(destination(next));
        if (current.pluginEntryRef && current.overlayToken) replace(withDestination(current, next));
      } }).catch(fail);
    },
    closePluginEntry() {
      if (!live() || (transaction && transaction.phase !== "closing")) return;
      const { pluginEntryRef, ...view } = options.view(); void pluginEntryRef;
      if (transaction) transaction.target = withDestination(transaction.target, view);
      options.commit(view);
    },
    openAccount(account: AccountTarget) {
      if (!live() || transaction || options.view().kind !== "role-detail") return;
      const next: WebViewState = { ...options.view(), mobilePage: undefined, account, roleTab: "accounts" };
      void options.navigation().request({ retainedEditors: options.retainedEditors(next), commit() {
        if (live() && !transaction) options.commit(destination(next));
      } }).catch(fail);
    },
    closeAccount() {
      if (!live() || (transaction && transaction.phase !== "closing")) return;
      const { account, ...view } = options.view(); void account;
      if (transaction) transaction.target = withDestination(transaction.target, view);
      options.commit(view);
    },
    setRoleTab(roleTab: RoleDetailTabId) {
      if (!live() || transaction || options.view().kind !== "role-detail") return;
      const { account, mobilePage, ...view } = options.view(); void mobilePage;
      const next = { ...view, roleTab, ...(roleTab === "accounts" && account ? { account } : {}) };
      options.commit(next);
      replace(withDestination(current, next));
    },
    openTool(tool: WebViewState["tool"]) {
      if (!live() || transaction) return;
      const next = { ...options.view(), tool };
      void options.navigation().request({ retainedEditors: options.retainedEditors(next), commit: () => {
        if (!live() || transaction) return;
        if (current.tool && current.tool !== tool && current.overlayToken) {
          nextOverlay = next;
          const { tool: previousTool, ...underlying } = options.view(); void previousTool;
          options.commit(underlying);
        } else options.commit(next);
      } }).catch(fail);
    },
    closeTool() {
      if (!live() || transaction) return;
      const { tool, ...view } = options.view();
      void tool;
      options.commit(view);
    },
    openImage: updateImage,
    closeImage: () => updateImage(""),
    goBack() { if (!transaction && live()) history.back(); },
    backToRoles() { void openView(webRoleListView()).catch(fail); },
    dispose() { disposed = true; transaction = null; nextOverlay = null; unsubscribe(); },
  };
}
