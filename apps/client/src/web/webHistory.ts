import type { ClientNavigation } from "../navigation/ClientNavigation";
import { isRecord } from "../shared/isRecord";

/** The browser shell's currently implemented destinations. */
export type WebViewState = { roleId: string; imageKey: string };
type Entry = WebViewState & { owner: "shiori-client"; lifetime: string; index: number; overlayToken: string };
type Transaction = { phase: "restoring" | "checking" | "replaying" | "closing"; target: Entry };

function entry(value: unknown, lifetime: string): Entry | null {
  if (!isRecord(value) || value.owner !== "shiori-client" || value.lifetime !== lifetime
    || typeof value.index !== "number" || !Number.isSafeInteger(value.index) || value.index < 0
    || typeof value.roleId !== "string" || typeof value.imageKey !== "string" || typeof value.overlayToken !== "string") return null;
  return { owner: "shiori-client", lifetime, index: value.index, roleId: value.roleId, imageKey: value.imageKey, overlayToken: value.overlayToken };
}

/** Browser history transactions; shared navigation remains the only leave/overlay authority. */
export function createWebHistory(options: {
  lifetime: string;
  isCurrent(): boolean;
  history: Pick<History, "state" | "pushState" | "replaceState" | "go" | "back">;
  url(): string;
  navigation(): Pick<ClientNavigation, "request" | "requestBack" | "overlays">;
  view(): WebViewState;
  commit(view: WebViewState): void;
  report(error: unknown): void;
}) {
  const { history, lifetime } = options;
  let current: Entry = { owner: "shiori-client", lifetime, index: 0, ...options.view(), overlayToken: "" };
  const entries = new Map<number, Entry>([[0, current]]);
  let transaction: Transaction | null = null;
  let disposed = false, restoringImage = false, interruptConfirmation = false, resettingOverlays = false;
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
    restoringImage = Boolean(target.imageKey && !token);
    current = { ...target, overlayToken: token };
    entries.set(current.index, current);
    history.replaceState(current, "", options.url());
    options.commit({ roleId: target.roleId, imageKey: target.imageKey });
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
    const allowed = await options.navigation().request({ nextDraftKey: null, commit: () => {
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
        apply({ ...current, index: 0, roleId: "", imageKey: "", overlayToken: "" });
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
      if (restoringImage) { restoringImage = false; replace(next); }
      else push({ ...next, index: current.index + 1 });
    }
  }
  const unsubscribe = options.navigation().overlays.subscribe(overlaysChanged);
  async function openRole(roleId: string) {
    if (transaction || !live()) return;
    await options.navigation().request({ nextDraftKey: null, commit: () => {
      if (!live()) return;
      const next = { ...current, roleId, imageKey: "", overlayToken: "" };
      if (current.roleId) replace(next); else push({ ...next, index: current.index + 1 });
      options.commit({ roleId, imageKey: "" });
    } });
  }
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
    openImage: updateImage,
    closeImage: () => updateImage(""),
    goBack() { if (!transaction && live()) history.back(); },
    backToRoles() { if (!transaction && live()) { if (current.index > 0) history.back(); else void openRole("").catch(fail); } },
    dispose() { disposed = true; transaction = null; unsubscribe(); },
  };
}
