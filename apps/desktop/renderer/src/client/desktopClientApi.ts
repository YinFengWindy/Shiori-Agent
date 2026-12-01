import { createClientApi } from "../../../../client/src/api/clientApi";
import type { DesktopInvoke } from "../shared/bridgeInvoke";

/** Binds shared business requests to the trusted desktop transport; private IPC stays separate. */
export function createDesktopClientApi(invoke: DesktopInvoke = request => window.miraDesktop.invoke(request)) {
  return createClientApi((method, payload) => invoke({ method, payload }));
}
