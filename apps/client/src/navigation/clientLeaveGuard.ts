/** Owner-issued reference, stable until the actual editor is retired. */
export type ClientEditorIdentity = Readonly<{ key: string; lifetime: number }>;
/** Read-only protection projection; draft values remain in their domain owner. */
export type ActiveClientEditor = Readonly<{
  identity: ClientEditorIdentity; label: string; dirty: boolean; pending: boolean; unknown: boolean;
  discard(): void | Promise<void>;
}>;
/** Root-stable source, including hidden children; unchanged snapshots keep their reference. */
export type ClientEditorSource = Readonly<{
  getSnapshot(): readonly ActiveClientEditor[];
  subscribe(listener: () => void): () => void;
}>;
/** All navigation mutations happen inside commit, after exact leaving owners agree. */
export type NavigationIntent = {
  retainedEditors: readonly ClientEditorIdentity[];
  commit(): void | Promise<void>;
  /** Only an explicit dismissal of this intent's leave prompt, never replacement or teardown. */
  onCancelLeave?(): void;
};
/** Authorization and actual source identities invalidate outstanding decisions. */
export type ClientNavigationContext = { lifetime: string; editorSources: readonly ClientEditorSource[] };
type Confirmation = null | { label: string; labels: readonly string[]; pending: boolean; unknown: boolean; busy: boolean; error: string };
type Pending = { intent: NavigationIntent; lifetime: string; identities: readonly ClientEditorIdentity[]; resolve(value: boolean): void; reject(error: unknown): void };
const protectedEditor = (editor: ActiveClientEditor) => editor.dirty || editor.pending || editor.unknown;

/** Guard whole intents; confirmation authorizes only the displayed exact owners. */
export function createClientLeaveGuard(context: () => ClientNavigationContext) {
  let pending: Pending | null = null;
  let discarding = false;
  let confirmation: Confirmation = null;
  const listeners = new Set<() => void>();
  const editors = () => context().editorSources.flatMap(source => source.getSnapshot());
  const leaving = (intent: NavigationIntent) => editors().filter(editor => protectedEditor(editor) && !intent.retainedEditors.includes(editor.identity));
  const emit = () => { for (const listener of listeners) listener(); };
  function publish(next: Confirmation) {
    if (confirmation && next && confirmation.label === next.label && confirmation.busy === next.busy && confirmation.pending === next.pending && confirmation.unknown === next.unknown && confirmation.error === next.error && confirmation.labels.length === next.labels.length && confirmation.labels.every((label, index) => label === next.labels[index])) { emit(); return; }
    confirmation = next; emit();
  }
  function show(error = "") {
    if (!pending) return;
    const owners = leaving(pending.intent), labels = owners.map(editor => editor.label);
    publish({ label: labels.join("、"), labels, pending: owners.some(editor => editor.pending), unknown: owners.some(editor => editor.unknown), busy: discarding, error });
  }
  function valid(request: Pending) {
    const live = editors();
    return context().lifetime === request.lifetime && request.identities.every(identity => live.some(editor => editor.identity === identity));
  }
  function clearPending() {
    const previous = pending;
    pending = null;
    publish(null);
    previous?.resolve(false);
  }
  function cancelLeave() {
    const intent = pending && valid(pending) ? pending.intent : null;
    clearPending();
    intent?.onCancelLeave?.();
  }
  function invalidate() {
    if (pending && !valid(pending)) clearPending();
    else if (pending) show();
    else emit();
  }
  async function commit(destination: Pending) {
    pending = null;
    publish(null);
    try { await destination.intent.commit(); destination.resolve(true); return true; }
    catch (error) { destination.reject(error); throw error; }
  }
  async function request(intent: NavigationIntent): Promise<boolean> {
    const previous = pending;
    pending = null;
    previous?.resolve(false);
    if (!discarding && !leaving(intent).length) {
      publish(null);
      await intent.commit();
      return true;
    }
    return new Promise<boolean>((resolve, reject) => {
      pending = { intent, lifetime: context().lifetime, identities: editors().map(editor => editor.identity), resolve, reject };
      show();
    });
  }
  async function confirmLeave(): Promise<boolean> {
    const captured = pending;
    if (!captured || discarding) return false;
    if (!valid(captured)) { clearPending(); return false; }
    const approved = leaving(captured.intent).map(editor => editor.identity);
    if (leaving(captured.intent).some(editor => editor.pending)) { show("正在提交，请等待操作结束"); return false; }
    discarding = true;
    show();
    try {
      for (const identity of approved) {
        const destination = pending;
        if (!destination) return false;
        if (!valid(captured) || !valid(destination)) { clearPending(); return false; }
        // A newer intent can retain an owner whose discard has not started.
        const editor = leaving(destination.intent).find(item => item.identity === identity);
        if (!editor) continue;
        if (editor.pending) throw new Error("正在提交，请等待操作结束");
        await editor.discard();
        if (!valid(captured) || (pending && !valid(pending))) { clearPending(); return false; }
      }
    } catch (error) {
      discarding = false;
      if (pending && valid(pending)) show(error instanceof Error ? error.message : String(error));
      else clearPending();
      return false;
    } finally { discarding = false; }
    const destination = pending;
    if (!destination) return false;
    if (!valid(captured) || !valid(destination)) { clearPending(); return false; }
    // New leaving/dirty owners were not authorized by the earlier confirmation.
    if (leaving(destination.intent).length) { show(); return false; }
    return commit(destination);
  }
  return {
    request, confirmLeave, cancelLeave, invalidate, dispose: clearPending,
    getSnapshot: () => confirmation,
    hasUnsavedChanges: () => editors().some(protectedEditor),
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
