import { useEffect } from "react";
import type React from "react";

type UseDesktopUiEffectsArgs = {
  pendingMessageNavigation: { roleId: string; messageKey: string } | null;
  setHighlightedMessageKey: React.Dispatch<React.SetStateAction<string>>;
  highlightedMessageKey: string;
};

/** Runs UI-only desktop effects such as message highlight expiry. */
export function useDesktopUiEffects({
  pendingMessageNavigation,
  setHighlightedMessageKey,
  highlightedMessageKey,
}: UseDesktopUiEffectsArgs) {
  useEffect(() => {
    if (!highlightedMessageKey) return;
    if (
      pendingMessageNavigation
      && pendingMessageNavigation.messageKey === highlightedMessageKey
    ) {
      return;
    }
    const timer = window.setTimeout(() => setHighlightedMessageKey(""), 2400);
    return () => window.clearTimeout(timer);
  }, [
    highlightedMessageKey,
    pendingMessageNavigation,
    setHighlightedMessageKey,
  ]);
}
