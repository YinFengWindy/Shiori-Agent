import type { ClientNavigation } from "../navigation/ClientNavigation";
import type { ClientEditorIdentity } from "../navigation/clientLeaveGuard";
import { isRecord } from "../shared/isRecord";

/** The browser shell's currently implemented destinations. */
export type WebViewState = { kind: "roles-list" | "chat" | "role-create" | "role-detail" | "role-assets" | "settings"; roleId: string; imageKey: string; draftId: string; tool?: "search" | "status" | "tasks" | "phone" };
/** The root route carries no hidden role or upload target. */
export function webRoleListView(): WebViewState { return { kind: "roles-list", roleId: "", imageKey: "", draftId: "" }; }
type Entry = WebViewState & { owner: "shiori-client"; lifetime: string; index: number; overlayToken: string };
type Transaction = { phase: "restoring" | "checking" | "replaying" | "closing"; target: Entry };

function entry(value: unknown, lifetime: string): Entry | null {
  if (!isRecord(value) || value.owner !== "shiori-client" || value.lifetime !== lifetime
    || typeof value.index !== "number" || !Number.isSafeInteger(value.index) || value.index < 0
    || (value.kind !== "roles-list" && value.kind !== "chat" && value.kind !== "role-create" && value.kind !== "role-detail" && value.kind !== "role-assets" && value.kind !== "settings")
    || (value.tool !== undefined && value.tool !== "search" && value.tool !== "status" && value.tool !== "tasks" && value.tool !== "phone")
    || typeof value.draftId !== "string" || typeof value.roleId !== "string" || typeof value.imageKey !== "string" || typeof value.overlayToken !== "string") return null;
  return { owner: "shiori-client", lifetime, index: value.index, kind: value.kind, draftId: value.draftId, roleId: value.roleId, imageKey: value.imageKey, overlayToken: value.overlayToken, ...(value.tool ? { tool: value.tool } : {}) };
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
  let current: Entry = { owner: "shiori-client", lifetime, index: 0, ...options.view(), overlayToken: "" };
  const entries = new Map<number, Entry>([[0, current]]);
  let transaction: Transaction | null = null;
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
    restoringOverlay = Boolean((target.imageKey || target.tool) && !token);
    current = { ...target, overlayToken: token };
    if (!target.tool) delete current.tool;
    entries.set(current.index, current);
    history.replaceState(current, "", options.url());
    options.commit({ kind: target.kind, draftId: target.draftId, roleId: target.roleId, imageKey: target.imageKey, ...(target.tool ? { tool: target.tool } : {}) });
  }
  function fail(error: unknown) { transaction = null; if (live()) options.report(error); }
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
        const reset = { ...current, index: 0, ...webRoleListView(), overlayToken: "" };
        delete reset.tool;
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
      return;
    }
    if (target.index === current.index) return;
    transaction = { phase: "restoring", target };
    history.go(current.index - target.index);
  }
  function overlaysChanged() {
    if (!live() || transaction) return;
    const tokens = options.navigation().overlays.getSnapshot();
    if (resettingOverlays) { if (!tokens.length) resettingOverlays = false; return; }
    const top = tokens.at(-1) ?? "";
    if (top === current.overlayToken) return;
    if (current.overlayToken && !tokens.includes(current.overlayToken)) {
      const previous = [...entries.values()].filter(item => item.index < current.index && item.overlayToken === top).at(-1);
      if (previous) {
        transaction = { phase: "closing", target: { ...previous, ...options.view(), overlayToken: top } };
        history.go(previous.index - current.index);
      } else replace({ ...current, ...options.view(), overlayToken: top });
      return;
    }
    if (top) {
      const next = { ...current, ...options.view(), overlayToken: top };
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
      const next = { ...current, ...view, overlayToken: "" };
      if (!view.tool) delete next.tool;
      if (current.kind === "chat" && view.kind === "chat") replace(next);
      else push({ ...next, index: current.index + 1 });
      options.commit(view);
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
    openTool(tool: WebViewState["tool"]) {
      if (!live() || transaction) return;
      const next = { ...options.view(), tool };
      void options.navigation().request({ retainedEditors: options.retainedEditors(next), commit: () => {
        if (live() && !transaction) options.commit(next);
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
    dispose() { disposed = true; transaction = null; unsubscribe(); },
  };
}
