import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage, type BridgeEvent, useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { RemoteAccessConfiguration, RemoteAccessStatus, RemoteConnectionCheck, RemotePairing } from "../../../src/remoteAccessContract";
import { parseTimestamp } from "../shared/format";
import { useBridgeRefreshedValue } from "../shared/useBridgeRefreshedValue";
import { createMobileAccessClient } from "./mobileAccessClient";

const client = createMobileAccessClient();
const refreshEvents = new Set(["bridge.ready"]);
type ShownPairing = RemotePairing & { deviceIds: string[]; origin: string; expiresAt: number };

/** Owns desktop remote-access actions and refreshes only while a QR is on screen. */
export function useMobileAccess() {
  const [pairing, setPairing] = useState<ShownPairing | null>(null);
  const [check, setCheck] = useState<RemoteConnectionCheck | null>(null);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const operation = useRef(false);
  const invitationVersion = useRef(0);
  const backendEpoch = useRef(0);
  const lifetime = useRef(0);
  useEffect(() => () => { lifetime.current += 1; }, []);

  const loaded = useCallback((status: RemoteAccessStatus) => {
    setPairing((shown) => shown && (
      !status.enabled || status.public_origin !== shown.origin ||
      status.devices.some((device) => !shown.deviceIds.includes(device.id))
    ) ? null : shown);
  }, []);
  const failOn = useCallback((event: BridgeEvent) => {
    if (event.method !== "bridge.exit") return null;
    invitationVersion.current += 1;
    backendEpoch.current += 1;
    setPairing(null);
    setCheck(null);
    return "本机后端已断开";
  }, []);
  const clearPairing = useCallback(() => {
    invitationVersion.current += 1;
    setPairing(null);
  }, []);
  const resource = useBridgeRefreshedValue({ load: client.status, refreshEvents, onLoaded: loaded, failOn, onError: clearPairing });
  const refreshRef = useLatestRef(resource.refresh);

  useEffect(() => {
    if (!pairing) return;
    let stopped = false;
    let pollTimer: number | undefined;
    const poll = async () => {
      if (!document.hidden) await refreshRef.current();
      if (!stopped) pollTimer = window.setTimeout(() => { void poll(); }, 3000);
    };
    pollTimer = window.setTimeout(() => { void poll(); }, 3000);
    const countdown = window.setInterval(() => {
      const current = Date.now();
      if (current >= pairing.expiresAt) setPairing(null);
      else setNow(current);
    }, 1000);
    return () => {
      stopped = true;
      window.clearTimeout(pollTimer);
      window.clearInterval(countdown);
    };
  }, [pairing, refreshRef]);

  const run = useCallback(async (action: () => Promise<void>) => {
    if (operation.current) return false;
    operation.current = true;
    const version = lifetime.current;
    setBusy(true);
    setActionError("");
    try {
      await action();
      return version === lifetime.current;
    } catch (error) {
      if (version === lifetime.current) setActionError(errorMessage(error, { includeDetail: true }));
      return false;
    } finally {
      operation.current = false;
      if (version === lifetime.current) setBusy(false);
    }
  }, []);

  const configure = async (configuration: RemoteAccessConfiguration) => run(async () => {
    // The previous invitation may already be invalidated even if the response is lost.
    clearPairing();
    setCheck(null);
    await client.configure(configuration);
    await resource.refresh();
  });
  const createPairing = async () => {
    const status = resource.value;
    if (!status || status.listener_state !== "listening") return;
    await run(async () => {
      clearPairing();
      const invitation = invitationVersion.current;
      const version = lifetime.current;
      const next = await client.createPairing();
      const expiresAt = parseTimestamp(next.expires_at)?.getTime();
      if (!expiresAt || expiresAt <= Date.now()) throw new Error("配对二维码已过期，请重新生成");
      if (version !== lifetime.current || invitation !== invitationVersion.current) return;
      setNow(Date.now());
      setPairing({ ...next, expiresAt, origin: status.public_origin, deviceIds: status.devices.map((device) => device.id) });
      await resource.refresh();
    });
  };
  const revoke = async (deviceId: string) => run(async () => {
    await client.revoke(deviceId);
    await resource.refresh();
  });
  const checkConnection = async () => run(async () => {
    setCheck(null);
    const version = lifetime.current;
    const backend = backendEpoch.current;
    const result = await client.check();
    if (version === lifetime.current && backend === backendEpoch.current) setCheck(result);
  });
  const refresh = async () => {
    setActionError("");
    return resource.refresh();
  };

  return {
    status: resource.value, loading: resource.loading, error: actionError || resource.error,
    busy, pairing, remainingMs: pairing ? Math.max(0, pairing.expiresAt - now) : 0,
    check, refresh, configure, createPairing, clearPairing, revoke, checkConnection,
  };
}
