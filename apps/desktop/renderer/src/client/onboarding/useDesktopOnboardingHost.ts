import { useEffect, useMemo, useState } from "react";
import { errorMessage, useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { OnboardingHost } from "../../../../../client/src/onboarding/useOnboardingController";
import type { useDesktopBridgeLifecycle } from "../../app/useDesktopBridgeLifecycle";

/** Windows supplies its real process identity, connection controls and workspace entry. */
export function useDesktopOnboardingHost({ scope, lifetime, bridge, openRole }: {
  scope: string;
  lifetime: string;
  bridge: Pick<ReturnType<typeof useDesktopBridgeLifecycle>, "refreshBridge" | "restartBridge">;
  openRole: Parameters<typeof import("../../app/useDesktopBridgeLifecycle").useDesktopBridgeLifecycle>[0]["openRole"];
}) {
  const [sessionId, setSessionId] = useState("");
  const [sessionError, setSessionError] = useState<Error | null>(null);
  const latest = useLatestRef({ bridge, openRole, lifetime });
  useEffect(() => {
    let active = true;
    void window.miraDesktop.applicationSessionId().then(id => { if (active) setSessionId(id); })
      .catch(error => { if (active) setSessionError(new Error(`首次设置读取失败：${errorMessage(error)}`)); });
    return () => { active = false; };
  }, []);
  const host = useMemo<OnboardingHost>(() => ({
    scope, sessionId, storage: window.localStorage, sessionStorage: window.sessionStorage, migrateWindowsProgress: true,
    async enterWorkspace(role) {
      if (latest.current.lifetime !== lifetime) return false;
      if (!await latest.current.bridge.refreshBridge() || latest.current.lifetime !== lifetime) return false;
      const opened = await latest.current.openRole(role.id, role, { recordHistory: true });
      if (!opened || latest.current.lifetime !== lifetime) return false;
      window.localStorage.setItem("miraDesktop.activeRoleId", role.id);
      return true;
    },
    async reconnect() {
      if (latest.current.lifetime !== lifetime) return;
      const status = await window.miraDesktop.bridgeStatus();
      if (latest.current.lifetime !== lifetime) return;
      if (!status.running) await latest.current.bridge.restartBridge();
      else await latest.current.bridge.refreshBridge();
    },
  }), [scope, lifetime, sessionId, latest]);
  // A failed process identity read cannot enroll or dismiss this instance; use the desktop recovery boundary.
  if (sessionError) throw sessionError;
  return host;
}
