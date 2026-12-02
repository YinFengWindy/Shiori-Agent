import type React from "react";
import type { ClientRole } from "../../../../client/src/api/responses.generated";
import type { SessionPayload } from "@yinfengwindy/shiori-sdk";

/** Select a formal resource, resolving old persisted display paths only through this role's descriptors. */
export function chooseRoleIllustration(role: ClientRole | null, session: SessionPayload | null, fallbackIllustration: string): string {
  if (!role) return "";
  const resources = role.illustration_resources ?? [];
  const resolve = (reference: string) => resources.find(item => item.resource.id === reference
    || item.asset_key === reference || role.illustrations_abs[role.illustrations.indexOf(item.asset_key)] === reference)?.resource.id ?? "";
  return resolve(String(session?.metadata.active_illustration ?? "")) || resolve(fallbackIllustration)
    || role.chat_background_resource?.id || "";
}

/** Desktop selection is presentation only; the shared editor owns its own draft. */
export function useRolePresentation({ activeRoleIdRef, setActiveRoleId, setActiveIllustration }: {
  activeRoleIdRef: { current: string };
  setActiveRoleId: React.Dispatch<React.SetStateAction<string>>;
  setActiveIllustration: React.Dispatch<React.SetStateAction<string>>;
}) {
  function applyRoleSnapshot(role: ClientRole, sessionOverride: SessionPayload | null = null): void {
    setActiveRoleId(role.id);
    activeRoleIdRef.current = role.id;
    const savedIllustration = window.localStorage.getItem("miraDesktop.activeIllustration") ?? "";
    setActiveIllustration(chooseRoleIllustration(role, sessionOverride, savedIllustration));
  }
  return { chooseIllustration: chooseRoleIllustration, applyRoleSnapshot };
}
