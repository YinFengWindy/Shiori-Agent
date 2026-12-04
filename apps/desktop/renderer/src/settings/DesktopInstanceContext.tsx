import { createContext, useContext, type ReactNode } from "react";
import type { InstanceController } from "../../../../client/src/instance/instanceController";
import type { DiagnosticsController } from "../../../../client/src/diagnostics/diagnosticsController";

const DesktopInstanceContext = createContext<{ instance: InstanceController; diagnostics: DiagnosticsController } | null>(null);

/** About and plugin settings share the one connected-instance action owner. */
export function DesktopInstanceProvider({ owner, diagnostics, children }: { owner: InstanceController; diagnostics: DiagnosticsController; children: ReactNode }) {
  return <DesktopInstanceContext.Provider value={{ instance: owner, diagnostics }}>{children}</DesktopInstanceContext.Provider>;
}

/** Native registry wrappers consume actual instance state without constructing another controller. */
export function useDesktopInstanceOwner(): InstanceController {
  const owner = useContext(DesktopInstanceContext);
  if (!owner) throw new Error("Desktop instance owner is unavailable");
  return owner.instance;
}

/** The native About page uses the root report owner and current-device file adapter. */
export function useDesktopDiagnosticsOwner(): DiagnosticsController {
  const owner = useContext(DesktopInstanceContext);
  if (!owner) throw new Error("Desktop diagnostic owner is unavailable");
  return owner.diagnostics;
}
