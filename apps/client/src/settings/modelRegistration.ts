import type { ModelRegistrationFormData } from "./settingsPageTypes";
import { modelCapacityError } from "./settingsValidation";
import { applyProviderPreset } from "./modelProviderPresets";

/** Creates an unsaved model registration, starting from the OpenAI preset. */
export function createModelRegistration(): ModelRegistrationFormData {
  return applyProviderPreset({ id: crypto.randomUUID(), provider: "", base_url: "", model: "", effort: "none", model_context_window: null, model_auto_compact_token_limit: null,
    credential: { kind: "empty", configured: false, available: false }, credentialEdit: { action: "clear" } }, "openai");
}

/**
 * Whether a new registration is complete enough to join the saved catalog:
 * the backend reaches every model through provider + base URL + model id.
 * The API key stays optional (local servers such as Ollama need none).
 */
export function isModelRegistrationComplete(registration: ModelRegistrationFormData): boolean {
  return hasModelCapacity(registration) && [registration.provider, registration.base_url, registration.model].every((value) => value.trim() !== "");
}

/** Whether the explicit window is filled and every entered capacity is valid, without guessing from its name. */
export function hasModelCapacity(registration: ModelRegistrationFormData) {
  return registration.model_context_window != null && modelCapacityError(registration) === null;
}
