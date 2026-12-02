/** All mutations belonging to one shell navigation happen inside commit. */
export type NavigationIntent = { nextDraftKey: string | null; commit(): void | Promise<void> };
/** One existing editor's identity, dirty status and real discard operation. */
export type ActiveClientEditor = { key: string; lifetime: number; label: string; dirty: boolean; discard(): void | Promise<void> };
/** Connection and editor lifetimes invalidate outstanding navigation decisions. */
export type ClientNavigationContext = { lifetime: string; editor: ActiveClientEditor | null };
type Confirmation = null | { label: string; busy: boolean; error: string };
type Pending = { intent: NavigationIntent; context: ClientNavigationContext; resolve(value: boolean): void; reject(error: unknown): void };

/** Guard whole navigation intents, retaining only the most recent pending request. */
export function createClientLeaveGuard(context: () => ClientNavigationContext) {
  let pending: Pending | null = null;
  let discarding: ClientNavigationContext | null = null;
  let confirmation: Confirmation = null;
  const listeners = new Set<() => void>();
  function publish(next: Confirmation) { confirmation = next; for (const listener of listeners) listener(); }
  function sameEditor(current: ClientNavigationContext, captured: ClientNavigationContext) {
    return current.lifetime === captured.lifetime
      && current.editor?.key === captured.editor?.key
      && current.editor?.lifetime === captured.editor?.lifetime;
  }
  function valid(request: Pending) { return sameEditor(context(), request.context); }
  function cancelLeave() {
    const previous = pending;
    pending = null;
    if (confirmation) publish(null);
    previous?.resolve(false);
  }
  function invalidate() { if (pending && !valid(pending)) cancelLeave(); }
  async function request(intent: NavigationIntent): Promise<boolean> {
    const previous = pending;
    pending = null;
    previous?.resolve(false);
    const current = context(), editor = current.editor;
    const awaitingDiscard = Boolean(discarding && sameEditor(current, discarding));
    if (!awaitingDiscard && (!editor?.dirty || editor.key === intent.nextDraftKey)) {
      if (confirmation) publish(null);
      await intent.commit();
      return true;
    }
    return new Promise<boolean>((resolve, reject) => {
      pending = { intent, context: current, resolve, reject };
      publish({ label: editor!.label, busy: discarding !== null, error: "" });
    });
  }
  async function confirmLeave(): Promise<boolean> {
    const current = pending;
    if (!current || discarding) return false;
    if (!valid(current)) { cancelLeave(); return false; }
    const captured = current.context;
    discarding = captured;
    publish({ label: current.context.editor!.label, busy: true, error: "" });
    let failure: { error: unknown } | null = null;
    try { await context().editor!.discard(); } catch (error) { failure = { error }; }
    discarding = null;
    // A request made during discard replaces the destination, never starts a
    // second discard and never crosses the unfinished operation.
    const destination = pending;
    if (!destination) return false;
    if (!valid(destination)) { cancelLeave(); return false; }
    if (!sameEditor(destination.context, captured)) {
      publish({ label: destination.context.editor!.label, busy: false, error: "" });
      return false;
    }
    if (failure) {
      publish({ label: destination.context.editor!.label, busy: false, error: failure.error instanceof Error ? failure.error.message : String(failure.error) });
      return false;
    }
    pending = null; publish(null);
    try { await destination.intent.commit(); destination.resolve(true); return true; }
    catch (error) { destination.reject(error); throw error; }
  }
  return {
    request, confirmLeave, cancelLeave, invalidate,
    getSnapshot: () => confirmation,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
