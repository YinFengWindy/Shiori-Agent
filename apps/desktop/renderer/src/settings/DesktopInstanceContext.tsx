import { createContext, useContext, type ReactNode } from "react";
import type { InstanceController } from "../../../../client/src/instance/instanceController";

const DesktopInstanceContext = createContext<InstanceController | null>(null);

/** About and plugin settings share the one connected-instance action owner. */
export function DesktopInstanceProvider({ owner, children }: { owner: InstanceController; children: ReactNode }) {
  return <DesktopInstanceContext.Provider value={owner}>{children}</DesktopInstanceContext.Provider>;
}

/** Native registry wrappers consume the root instance controller. */
export function useDesktopInstanceOwner(): InstanceController {
  const owner = useContext(DesktopInstanceContext);
  if (!owner) throw new Error("Desktop instance owner is unavailable");
  return owner;
}
