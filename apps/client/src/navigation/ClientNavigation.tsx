import React, { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { createClientLeaveGuard, type ClientNavigationContext, type NavigationIntent } from "./clientLeaveGuard";
import { createClientOverlayStack, type ClientOverlayRegistration } from "./clientOverlayStack";
export type { ActiveClientEditor, ClientEditorIdentity, ClientEditorSource, NavigationIntent } from "./clientLeaveGuard";
export type { ClientOverlayRegistration, ClientOverlayStack } from "./clientOverlayStack";

/** Own only leave confirmation and overlay ordering; the shell owns navigation. */
export function useClientNavigation(options: ClientNavigationContext) {
  const latest = useLatestRef(options);
  const guard = useMemo(() => createClientLeaveGuard(() => latest.current), [latest]);
  // Old authorization tokens and their callbacks must never enter the new stack.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const overlays = useMemo(() => createClientOverlayStack(), [options.lifetime]);
  const confirmation = useSyncExternalStore(guard.subscribe, guard.getSnapshot, guard.getSnapshot);
  const hasUnsavedChanges = useSyncExternalStore(guard.subscribe, guard.hasUnsavedChanges, guard.hasUnsavedChanges);
  useEffect(() => {
    const unsubscribes = options.editorSources.map(source => source.subscribe(guard.invalidate));
    guard.invalidate();
    return () => { for (const unsubscribe of unsubscribes) unsubscribe(); };
  }, [guard, options.lifetime, options.editorSources]);
  useEffect(() => () => guard.cancelLeave(), [guard]);
  const requestBack = useCallback(async (intent: NavigationIntent | null): Promise<"handled" | "root"> => {
    if (overlays.dismissTop() !== "empty") return "handled";
    if (!intent) return "root";
    await guard.request(intent);
    return "handled";
  }, [guard, overlays]);
  return useMemo(() => ({ request: guard.request, requestBack, confirmation, hasUnsavedChanges, confirmLeave: guard.confirmLeave, cancelLeave: guard.cancelLeave, overlays }), [guard, requestBack, confirmation, hasUnsavedChanges, overlays]);
}

/** The shared interaction owner supplied to descendants of a shell. */
export type ClientNavigation = ReturnType<typeof useClientNavigation>;
const NavigationContext = createContext<ClientNavigation | null>(null);

/** Install the single overlay Escape boundary for this client. */
export function ClientNavigationProvider({ navigation, children }: { navigation: ClientNavigation; children: ReactNode }) {
  const overlays = navigation.overlays;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || overlays.dismissTop() === "empty") return;
      event.preventDefault();
      event.stopPropagation();
    };
    // Nested controls (including portalled SDK Selects) consume Escape first.
    // Base UI's document handler also prevents a dialog dismissal from reaching
    // this window boundary, so one key never dismisses a second overlay.
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [overlays]);
  return <NavigationContext.Provider value={navigation}>{children}</NavigationContext.Provider>;
}

/** Read shared interaction operations without reaching into a shell's router. */
export function useClientNavigationContext(): ClientNavigation {
  const navigation = useContext(NavigationContext);
  if (!navigation) throw new Error("ClientNavigationProvider is required");
  return navigation;
}

/** Register an open overlay once; changing callbacks never changes its stack order. */
export function useClientOverlay(open: boolean, registration: ClientOverlayRegistration) {
  const { overlays } = useClientNavigationContext();
  const latest = useLatestRef(registration);
  useEffect(() => {
    if (!open) return;
    return overlays.register({ dismiss: () => latest.current.dismiss(), canDismiss: () => latest.current.canDismiss?.() !== false }).unregister;
  }, [open, overlays, latest]);
}
