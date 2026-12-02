import type React from "react";
import type { ClientRole } from "../../../../client/src/api/responses.generated";

/** Select the desktop role; its background is derived from the shared role cache. */
export function useRolePresentation({ activeRoleIdRef, setActiveRoleId }: {
  activeRoleIdRef: { current: string };
  setActiveRoleId: React.Dispatch<React.SetStateAction<string>>;
}) {
  function applyRoleSnapshot(role: ClientRole): void {
    setActiveRoleId(role.id);
    activeRoleIdRef.current = role.id;
  }
  return { applyRoleSnapshot };
}
