/** A paired owner device, with its credential kept exclusively by the backend. */
export type RemoteDevice = {
  id: string;
  name: string;
  platform: "android";
  created_at: string;
  last_seen_at: string | null;
  expires_at: string;
};

/** Persisted remote-entry configuration; independent of model/runtime settings. */
export type RemoteAccessConfiguration = {
  enabled: boolean;
  public_origin: string;
  port: number;
};

/** Authoritative state returned only to the trusted Windows client. */
export type RemoteAccessStatus = RemoteAccessConfiguration & {
  instance_id: string;
  local_url: string;
  listener_state: "disabled" | "listening" | "error";
  error: string | null;
  devices: RemoteDevice[];
};

/** One short-lived invitation. Keep it in memory only, never in desktop settings. */
export type RemotePairing = {
  pairing_url: string;
  qr_data_url: string;
  expires_at: string;
};

/** Result of checking the configured public hostname against this running instance. */
export type RemoteConnectionCheck = {
  ok: boolean;
  message: string;
  checked_at: string;
};
