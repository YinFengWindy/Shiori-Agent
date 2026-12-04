import type { RemoteConfigurationPatch } from "../api/requests.generated";
import type { ClientRemoteStatus } from "../api/responses.generated";

/** Text remains in the root draft even while a port is incomplete or invalid. */
export type RemoteAccessDraft = { enabled: boolean; origin: string; port: string };

/** Project only the editable fields from the authoritative listener snapshot. */
export function remoteAccessDraft(status: ClientRemoteStatus): RemoteAccessDraft {
  return { enabled: status.enabled, origin: status.public_origin, port: String(status.port) };
}

/** Keep typing that happened after submission or after a background read began. */
export function mergeRemoteAccessDraft(current: RemoteAccessDraft, baseline: RemoteAccessDraft, next: RemoteAccessDraft): RemoteAccessDraft {
  return {
    enabled: current.enabled === baseline.enabled ? next.enabled : current.enabled,
    origin: current.origin === baseline.origin ? next.origin : current.origin,
    port: current.port === baseline.port ? next.port : current.port,
  };
}

/** Compare text as entered, including invalid input which still needs a leave guard. */
export function remoteAccessDirty(status: ClientRemoteStatus | null, draft: RemoteAccessDraft | null): boolean {
  if (!status || !draft) return false;
  const baseline = remoteAccessDraft(status);
  return draft.enabled !== baseline.enabled || draft.origin !== baseline.origin || draft.port !== baseline.port;
}

/** Build changed fields only; the server retains final HTTPS and persistence authority. */
export function remoteAccessPatch(status: ClientRemoteStatus, draft: RemoteAccessDraft): RemoteConfigurationPatch {
  if (!/^\d+$/.test(draft.port) || !Number.isSafeInteger(Number(draft.port))
    || Number(draft.port) < 1024 || Number(draft.port) > 65535) throw new Error("接入端口应为 1024–65535 的整数");
  const patch: RemoteConfigurationPatch = {};
  if (draft.enabled !== status.enabled) patch.enabled = draft.enabled;
  if (draft.origin.trim() !== status.public_origin) patch.public_origin = draft.origin.trim();
  if (Number(draft.port) !== status.port) patch.port = Number(draft.port);
  return patch;
}
