import { useEffect } from "react";
import { errorMessage, useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ClientRequest } from "../../../../client/src/api/clientApi";
import { locateNotification } from "../../../../client/src/chat/locateNotification";
import type { MessageNavigator } from "../../../../client/src/chat/messageNavigator";
import type { FeedbackReporter } from "../shared/feedback/feedbackStore";

/** A click is acknowledged only after the shared draft guard and message lookup both succeed. */
export function useDesktopNotificationNavigation({ ready, request, navigator, feedback }: {
  ready: boolean; request: ClientRequest; navigator: MessageNavigator; feedback: FeedbackReporter;
}) {
  const latest = useLatestRef(feedback);
  useEffect(() => {
    if (!ready) return;
    let cancelled = false, requestVersion = 0;
    let lastTargetId: number | null = null;
    const api = window.miraDesktop.notifications;
    async function navigate() {
      const version = ++requestVersion;
      const target = await api.getPending();
      if (cancelled || version !== requestVersion || !target || target.id === lastTargetId) return;
      lastTargetId = target.id;
      const current = () => !cancelled && lastTargetId === target.id;
      if (await locateNotification(target, request, navigator, current) && current()) await api.acknowledge(target.id);
    }
    const onClicked = () => {
      void navigate().catch(error => {
        if (!cancelled) latest.current.error(`打开通知会话失败：${errorMessage(error)}`);
      });
    };
    const unsubscribe = api.onClicked(onClicked);
    onClicked();
    return () => { cancelled = true; unsubscribe(); };
  }, [latest, ready, request, navigator]);
}
