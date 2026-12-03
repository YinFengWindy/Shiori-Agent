import { useEffect } from "react";
import { useClientApplication } from "../../../../client/src/application/ClientApplication";
import { useRoleModelSelection as useSharedRoleModelSelection } from "../../../../client/src/roles/useRoleModelSelection";
import { mascotFeedback as feedback } from "../shared/mascot/mascotFeedback";
export type { RoleModelSelectionChange } from "../../../../client/src/roles/useRoleModelSelection";

/** Keep Windows status notifications around the common model-selection command. */
export function useRoleModelSelection(activeRoleId: string, bridgeReady: boolean) {
  const services = useClientApplication();
  const selection = useSharedRoleModelSelection({ services, roleId: activeRoleId, ready: bridgeReady });
  useEffect(() => { if (selection.error) feedback.error(selection.error); }, [selection.error]);
  return selection;
}
