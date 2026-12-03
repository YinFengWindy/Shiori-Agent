import type { ClientRequest } from "../api/clientApi";
import type { ModelRegistrationFormData } from "./settingsPageTypes";
/** A probe's presentation belongs only to its exact editable connection. */
export type ModelConnectionTestView = { status: "idle" } | { status: "testing" }
  | { status: "success"; latencyMs: number } | { status: "failure"; message: string; detail?: string };
/** Finished state observed by the first-run presentation. */
export type ModelConnectionTestOutcome = Extract<ModelConnectionTestView, { status: "success" | "failure" }>;
/** Credential material is used only for an in-memory identity, never persisted or logged. */
export function modelConnectionKey(model: ModelRegistrationFormData) {
  return JSON.stringify([model.id, model.provider, model.base_url, model.model, model.credentialEdit]);
}
/** Probe unsaved fields through the same authorized service without applying configuration. */
export async function testModelConnection(request: ClientRequest, model: ModelRegistrationFormData, existing: boolean): Promise<ModelConnectionTestOutcome> {
  const result = await request("models.test", { ...(existing ? { registration_id: model.id } : {}),
    provider: model.provider, base_url: model.base_url, model: model.model, credential: model.credentialEdit });
  return result.ok ? { status: "success", latencyMs: result.latency_ms } : { status: "failure", message: result.message, detail: result.detail };
}
