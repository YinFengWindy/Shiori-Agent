import type { BridgeEvent } from "@yinfengwindy/shiori-sdk";
import type { RemoteAccessStatus, RemoteDevice, RemotePairing } from "../../../src/remoteAccessContract";

/** A stateful local host for interaction and connection-lifecycle regressions. */
export function mobileAccessTestHost() {
  const listeners = new Set<(event: BridgeEvent) => void>();
  const state = {
    status: {
      enabled: true, public_origin: "https://shiori.example.com", port: 18765,
      local_url: "http://127.0.0.1:18765", instance_id: "instance-one", listener_state: "listening", error: null, devices: [],
    } as RemoteAccessStatus,
    reads: 0, revokeError: "", pair: null as Promise<RemotePairing> | null,
  };
  const miraDesktop = {
    onEvent: (listener: (event: BridgeEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
    invoke: async ({ method, payload }: { method: string; payload: Record<string, unknown> }) => {
      let result: unknown;
      if (method === "remote.status") { state.reads += 1; result = state.status; }
      else if (method === "remote.configure") {
        if (typeof payload.enabled !== "boolean" || typeof payload.public_origin !== "string" || typeof payload.port !== "number") throw Error("invalid configuration");
        state.status = { ...state.status, enabled: payload.enabled, public_origin: payload.public_origin, port: payload.port,
          devices: payload.public_origin === state.status.public_origin ? state.status.devices : [],
          listener_state: payload.enabled ? "listening" : "disabled", local_url: `http://127.0.0.1:${payload.port}` };
        result = state.status;
      } else if (method === "remote.pairing.create") result = state.pair ? await state.pair : pairingFixture();
      else if (method === "remote.devices.revoke") {
        if (state.revokeError) return { id: "reply", type: "response", method, payload: {}, error: { code: "revoke_failed", message: state.revokeError } };
        state.status = { ...state.status, devices: state.status.devices.filter((device) => device.id !== payload.device_id) };
        result = state.status;
      } else if (method === "remote.check") result = { ok: false, message: "外网入口不可达", checked_at: new Date().toISOString() };
      else throw Error(`unexpected method ${method}`);
      return { id: "reply", type: "response", method, payload: result, error: null };
    },
  };
  const emit = (method: string) => { for (const listener of listeners) listener({ id: "event", type: "event", method, payload: {} }); };
  return { state, miraDesktop, emit, listeners };
}

/** A short-lived invitation with an inert PNG for DOM tests. */
export function pairingFixture(): RemotePairing {
  return { pairing_url: "https://shiori.example.com/pair#secret", qr_data_url: "data:image/png;base64,cXI=", expires_at: new Date(Date.now() + 10_000).toISOString() };
}

/** A paired device used to exercise revocation and invitation consumption. */
export function deviceFixture(): RemoteDevice {
  return { id: "phone-1", name: "我的手机", platform: "android", created_at: "2026-11-30T08:00:00Z", last_seen_at: null, expires_at: "2027-02-28T08:00:00Z" };
}

/** Finds a visible button by its complete text. */
export function mobileButton(root: ParentNode, name: string) {
  const button = Array.from(root.querySelectorAll("button")).find((element) => element.textContent === name);
  if (!button) throw Error(`Missing button: ${name}`);
  return button;
}
