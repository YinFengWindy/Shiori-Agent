import { BridgeError } from "@yinfengwindy/shiori-sdk";
import { isRecord } from "../shared/isRecord";
import type { ClientMethod, ClientRequestMap } from "./requests.generated";
import type { ClientResponseMap } from "./responses.generated";
import { isClientEvent, isClientEventMethod, isClientResponse, type ClientEvent } from "./clientDecoder";

/** A rejected command is known not to have been accepted; other failures require reconciliation. */
export type ClientErrorOutcome = "rejected" | "unknown";

/** Business and transport failures retain server diagnostics without guessing whether a write committed. */
export class ClientApiError extends BridgeError {
  constructor(
    message: string,
    code: string,
    readonly outcome: ClientErrorOutcome = "unknown",
    details?: Record<string, unknown>,
  ) {
    super(message, code, details);
    this.name = "ClientApiError";
  }
}

/** Only explicit rejection evidence permits a caller to discard a pending operation. */
export function isUncertainClientError(error: unknown): boolean {
  return !(error instanceof ClientApiError) || error.outcome === "unknown";
}

/** Transport adapters correlate requests and return the original response envelope. */
export type ClientTransport = <M extends ClientMethod>(
  method: M,
  payload: ClientRequestMap[M],
) => Promise<unknown>;

/** One fully decoded business response contract for every client. */
export type ClientRequest = <M extends ClientMethod>(
  method: M,
  payload: ClientRequestMap[M],
) => Promise<ClientResponseMap[M]>;

function invalidResponse(): never {
  throw new ClientApiError("业务接口响应格式无效", "invalid_response");
}

/** Ignore private events; reject malformed registered events before state changes. */
export function decodeClientEvent(value: unknown): ClientEvent | null {
  if (!isRecord(value) || typeof value.method !== "string" || !isClientEventMethod(value.method)) return null;
  if (!isClientEvent(value)) throw new ClientApiError("业务事件格式无效", "invalid_event");
  return value;
}

function responsePayload(method: ClientMethod, response: unknown): Record<string, unknown> {
  if (!isRecord(response) || response.type !== "response"
    || typeof response.id !== "string" || !response.id
    || response.method !== method || !isRecord(response.payload)) return invalidResponse();
  if (response.error === null) return response.payload;
  const error = response.error;
  if (!isRecord(error) || typeof error.code !== "string" || !error.code
    || typeof error.message !== "string"
    || (error.details !== undefined && !isRecord(error.details))) return invalidResponse();
  // Error codes can follow persistence. Only the server's pre-execution rejection
  // evidence permits rollback; a missing or unknown marker requires reconciliation.
  const outcome = error.details?.request_outcome === "rejected" ? "rejected" : "unknown";
  throw new ClientApiError(error.message, error.code, outcome, error.details);
}

/** Applies the same envelope validation and error semantics to every host transport. */
export function createClientApi(transport: ClientTransport): { request: ClientRequest } {
  return {
    async request(method, payload) {
      const result = responsePayload(method, await transport(method, payload));
      if (!isClientResponse(method, result)) return invalidResponse();
      return result;
    },
  };
}
