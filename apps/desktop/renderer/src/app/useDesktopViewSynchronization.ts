import { useEffect, useRef } from "react";
import type { ClientSessionStore } from "../../../../client/src/session/clientSessionStore";
import type { AppMainView } from "../shared/types";

type UseDesktopViewSynchronizationArgs = {
  mainView: AppMainView;
  activeRoleId: string;
  sessionLoaded: boolean;
  windowVisible: boolean;
  store: ClientSessionStore;
};

/** Synchronizes view-derived shell state without adding business effects to the renderer entrypoint. */
export function useDesktopViewSynchronization({
  mainView,
  activeRoleId,
  sessionLoaded,
  windowVisible,
  store,
}: UseDesktopViewSynchronizationArgs) {
  const lastNonSettingsViewRef = useRef<AppMainView>({ kind: "chat" });

  useEffect(() => {
    if (mainView.kind !== "settings") {
      lastNonSettingsViewRef.current = mainView;
    }
  }, [mainView]);

  useEffect(() => {
    store.observeRole(activeRoleId, mainView.kind === "chat" && windowVisible && sessionLoaded);
  }, [mainView.kind, activeRoleId, windowVisible, sessionLoaded, store]);

  return lastNonSettingsViewRef;
}
