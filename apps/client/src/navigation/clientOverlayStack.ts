/** A mounted overlay owns its own open state and focus restoration. */
export type ClientOverlayRegistration = { dismiss(): void; canDismiss?(): boolean };

/** A single ordered dismissal boundary for Back and Escape. */
export type ClientOverlayStack = {
  register(overlay: ClientOverlayRegistration): { token: string; unregister(): void };
  dismissTop(): "dismissed" | "blocked" | "empty";
  getSnapshot(): readonly string[];
  subscribe(listener: () => void): () => void;
};

/** Keep dismissal callbacks, not a second copy of menu or lightbox state. */
export function createClientOverlayStack(): ClientOverlayStack {
  let sequence = 0;
  let snapshot: readonly string[] = [];
  const entries = new Map<string, ClientOverlayRegistration>();
  const listeners = new Set<() => void>();
  const publish = () => { snapshot = [...entries.keys()]; for (const listener of listeners) listener(); };
  return {
    register(overlay) {
      const token = `overlay:${++sequence}`;
      entries.set(token, overlay); publish();
      return { token, unregister() { if (entries.delete(token)) publish(); } };
    },
    dismissTop() {
      const token = snapshot.at(-1);
      const overlay = token ? entries.get(token) : undefined;
      if (!overlay) return "empty";
      if (overlay.canDismiss?.() === false) return "blocked";
      overlay.dismiss();
      return "dismissed";
    },
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
