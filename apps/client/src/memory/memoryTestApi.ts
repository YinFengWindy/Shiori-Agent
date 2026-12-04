import { createClientApi } from "../api/clientApi";

/** Controlled real public decoder for migrated memory paging/detail regressions. */
export type MemoryTestResponder = (method: string, payload: Record<string, unknown>) => Record<string, unknown> | Promise<Record<string, unknown>>;

/** Fixtures explicitly contain provider revision; the harness does not invent DTO fields. */
export function createMemoryTestApi(respond: MemoryTestResponder) {
  const calls: Array<{ name: string; params: Record<string, unknown> }> = [];
  const api = createClientApi(async (method, payload) => {
    calls.push({ name: method, params: payload });
    return { id: "test", type: "response", method, error: null, payload: await respond(method, payload) };
  });
  return { request: api.request, calls };
}
