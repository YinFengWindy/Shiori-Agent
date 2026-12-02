import { useEffect, useRef } from "react";
import type { AppMainView } from "../shared/types";

type UseDesktopViewSynchronizationArgs = {
  mainView: AppMainView;
};

/** Synchronizes view-derived shell state without adding business effects to the renderer entrypoint. */
export function useDesktopViewSynchronization({
  mainView,
}: UseDesktopViewSynchronizationArgs) {
  const lastNonSettingsViewRef = useRef<AppMainView>({ kind: "chat" });

  useEffect(() => {
    if (mainView.kind !== "settings") {
      lastNonSettingsViewRef.current = mainView;
    }
  }, [mainView]);

  return lastNonSettingsViewRef;
}
