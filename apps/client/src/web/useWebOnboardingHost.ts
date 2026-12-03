import { useMemo, useState } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { OnboardingHost } from "../onboarding/useOnboardingController";
import type { WebClient } from "./useWebClient";
import type { useWebNavigation } from "./useWebNavigation";

/** Browser tutorial dismissal belongs to this tab; pairing and navigation remain real shell operations. */
export function useWebOnboardingHost(client: WebClient, routes: ReturnType<typeof useWebNavigation>, scope: string) {
  const [sessionId] = useState(() => {
    const key = "shiori.client.tab-session";
    const saved = window.sessionStorage.getItem(key);
    if (saved) return saved;
    const created = crypto.randomUUID();
    window.sessionStorage.setItem(key, created);
    return created;
  });
  const lifetime = client.lifetime;
  const latest = useLatestRef({ client, routes });
  return useMemo<OnboardingHost>(() => ({
    scope, sessionId, storage: window.localStorage, sessionStorage: window.sessionStorage,
    async enterWorkspace(role) {
      if (latest.current.client.lifetime !== lifetime) return false;
      const session = await latest.current.client.services.sessions.sync(role.id);
      if (!session || latest.current.client.lifetime !== lifetime) return false;
      return latest.current.routes.openView({ kind: "chat", roleId: role.id, imageKey: "", draftId: "" });
    },
    async reconnect() {
      if (latest.current.client.lifetime === lifetime) await latest.current.client.connect();
    },
  }), [scope, sessionId, lifetime, latest]);
}
