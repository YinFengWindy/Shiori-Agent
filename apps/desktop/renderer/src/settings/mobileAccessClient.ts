import type { RemoteAccessConfiguration, RemoteAccessStatus, RemoteConnectionCheck, RemotePairing } from "../../../src/remoteAccessContract";
import { invokeBridgePayload, type DesktopInvoke } from "../shared/bridgeInvoke";

/** Trusted desktop management RPCs; none of these methods is a public phone API. */
export function createMobileAccessClient(invoke?: DesktopInvoke) {
  const call = <T>(method: string, payload: Record<string, unknown>) =>
    invokeBridgePayload<T>(invoke ?? window.miraDesktop.invoke, method, payload);
  return {
    status: () => call<RemoteAccessStatus>("remote.status", {}),
    configure: (configuration: RemoteAccessConfiguration) => call<RemoteAccessStatus>("remote.configure", configuration),
    createPairing: () => call<RemotePairing>("remote.pairing.create", {}),
    revoke: (deviceId: string) => call<RemoteAccessStatus>("remote.devices.revoke", { device_id: deviceId }),
    check: () => call<RemoteConnectionCheck>("remote.check", {}),
  };
}
