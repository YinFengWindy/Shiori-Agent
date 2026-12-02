import { isRecord } from "../shared/isRecord";
import type { ClientMethod } from "./requests.generated";
import {
  CLIENT_EVENT_SCHEMAS, CLIENT_RESPONSE_SCHEMAS, CLIENT_SCHEMA_DEFINITIONS, matchesClientSchema,
  type ClientEventMap, type ClientEventMethod, type ClientResponseMap,
} from "./responses.generated";

/** Generated types and validators share the backend model registry. No host projects DTOs. */
export function isClientResponse<M extends ClientMethod>(method: M, value: unknown): value is ClientResponseMap[M] {
  return matchesClientSchema(CLIENT_RESPONSE_SCHEMAS[method], value);
}

/** Registered events carry one connection-wide cursor, independent of the selected role. */
export type ClientEvent = { [M in ClientEventMethod]: {
  method: M; payload: ClientEventMap[M]; epoch: string; watermark: number; connection_id: string;
} }[ClientEventMethod];

/** Private desktop events have their own owner and do not occupy the business cursor. */
export function isClientEventMethod(method: string): method is ClientEventMethod {
  return Object.hasOwn(CLIENT_EVENT_SCHEMAS, method);
}

/** Validate the complete registered event before any state or cursor changes. */
export function isClientEvent(value: unknown): value is ClientEvent {
  if (!isRecord(value) || typeof value.method !== "string" || !isClientEventMethod(value.method)
    || typeof value.epoch !== "string" || !value.epoch || typeof value.connection_id !== "string" || !value.connection_id
    || typeof value.watermark !== "number" || !Number.isSafeInteger(value.watermark) || value.watermark < 1) return false;
  return matchesClientSchema(CLIENT_EVENT_SCHEMAS[value.method], value.payload);
}

/** Validate an HTTP or native resource value against the same generated model registry. */
export function isClientModel<N extends keyof typeof CLIENT_SCHEMA_DEFINITIONS>(name: N, value: unknown): boolean {
  return matchesClientSchema(name, value);
}
