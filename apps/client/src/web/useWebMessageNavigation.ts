import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { useClientApplication } from "../application/ClientApplication";
import { createMessageNavigator } from "../chat/messageNavigator";
import type { ChatMessageNavigationScroller } from "../chat/useChatScrollController";
import type { ChatMessageReference } from "../shared/types";

/** Adapts browser navigation and real list mounts to the shared message intent owner. */
export function useWebMessageNavigation(roleId: string, active: boolean,
  navigate: (roleId: string, current: () => boolean) => Promise<boolean>) {
  const { sessions } = useClientApplication();
  const latest = useLatestRef(navigate);
  const navigator = useMemo(() => createMessageNavigator({ sessions, navigate: (id, current) => latest.current(id, current) }), [sessions, latest]);
  const snapshot = useSyncExternalStore(navigator.subscribe, navigator.getSnapshot, navigator.getSnapshot);
  useEffect(() => sessions.subscribe(() => navigator.reconcile()), [sessions, navigator]);
  useEffect(() => () => navigator.cancel(), [navigator]);
  useEffect(() => { navigator.observeRole(active ? roleId : ""); }, [navigator, roleId, active]);
  function jumpToMessage(target: ChatMessageReference) { void navigator.locate({ roleId, ...target }); }
  return { navigator, error: snapshot.error, highlightedMessageKey: snapshot.roleId === roleId ? snapshot.highlightedMessageKey : "", jumpToMessage,
    onMessageNavigationTargetMounted: (key: string, element: HTMLElement, scroll: ChatMessageNavigationScroller) => navigator.mounted(roleId, key, element, scroll) };
}
