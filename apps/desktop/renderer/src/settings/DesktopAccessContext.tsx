import { createContext, useContext, type ReactNode } from "react";
import type { RemoteAccessController } from "../../../../client/src/access/remoteAccessController";

const DesktopAccessContext = createContext<RemoteAccessController | null>(null);

/** The native registry renders the same access owner created above all settings routes. */
export function DesktopAccessProvider({ owner, children }: { owner: RemoteAccessController; children: ReactNode }) {
  return <DesktopAccessContext.Provider value={owner}>{children}</DesktopAccessContext.Provider>;
}

/** Registry sections cannot create another listener draft or pairing lifetime. */
export function useDesktopAccessOwner(): RemoteAccessController {
  const owner = useContext(DesktopAccessContext);
  if (!owner) throw new Error("Desktop access owner is unavailable");
  return owner;
}
