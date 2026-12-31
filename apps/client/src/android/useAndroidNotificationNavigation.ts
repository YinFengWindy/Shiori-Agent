import { useEffect } from "react";
import { errorMessage, useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ClientRequest } from "../api/clientApi";
import type { MessageNavigator } from "../chat/messageNavigator";
import { locateNotification } from "../chat/locateNotification";
import type { ReportViewing } from "../chat/useConversationVisibility";
import { androidRequest } from "./nativeBridge";

/** The native lease expires independently when the document or Activity stops reporting. */
export const reportAndroidViewing: ReportViewing = view => {
  void androidRequest("notificationView", view ?? {}).catch(() => {
    // A retired document must not be able to acquire or clear the new login's lease.
  });
};

/** A tap may predate React startup, account confirmation, or the resumed main frame. */
export function useAndroidNotificationNavigation(options: {
  active: boolean; instanceId: string; deviceId: string; request: ClientRequest;
  navigator: MessageNavigator; report(message: string): void;
}) {
  const { active, instanceId, deviceId, request, navigator } = options;
  const latest = useLatestRef(options.report);
  useEffect(() => {
    if (!active || !instanceId || !deviceId) return;
    let disposed = false, requestVersion = 0, last = "";
    async function check() {
      // A new tap can replace the current one while its leave prompt is still open.
      const version = ++requestVersion;
      try {
        const { target } = await androidRequest("pendingNotification", {});
        if (disposed || version !== requestVersion || !target || target.id === last) return;
        last = target.id;
        if (target.instanceId !== instanceId || target.deviceId !== deviceId) throw new Error("原设备授权已失效");
        const current = () => !disposed && last === target.id;
        await locateNotification(target, request, navigator, current, () => androidRequest("acknowledgeNotification", { id: target.id }));
      } catch (error) {
        if (!disposed) latest.current(`打开通知会话失败：${errorMessage(error)}`);
      }
    }
    const refresh = () => { void check(); };
    refresh();
    window.addEventListener("shiori-notification-clicked", refresh);
    const poll = window.setInterval(refresh, 3000);
    return () => {
      disposed = true;
      window.removeEventListener("shiori-notification-clicked", refresh);
      window.clearInterval(poll);
    };
  }, [active, instanceId, deviceId, request, navigator, latest]);
}
