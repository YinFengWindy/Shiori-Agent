import type { AdvancedSettingsPatch, ModelChanges, ModelFieldsPatch, SettingsPatch } from "../api/requests.generated";
import type { ModelRegistrationFormData, SettingsFormData, SettingsSnapshot } from "./settingsPageTypes";

/** Only primitive editable model fields belong in an update. */
const modelFields = ["provider", "base_url", "model", "effort", "model_context_window", "model_auto_compact_token_limit"] as const;
/** Compare plain in-memory settings data without exposing its contents. */
export function settingsEqual(left: unknown, right: unknown) { return JSON.stringify(left) === JSON.stringify(right); }
/** Convert a safe snapshot into an editor without retrieving any stored credential. */
export function settingsDraft(snapshot: SettingsSnapshot): SettingsFormData {
  return { advanced: { ...snapshot.advanced }, streaming_enabled: snapshot.streaming_enabled,
    models: snapshot.models.map(model => ({ ...structuredClone(model), credentialEdit: { action: "keep" } })), removals: [] };
}
/** Derive changed fields; never replace the server's entire registry or advanced table. */
export function settingsPatch(snapshot: SettingsSnapshot, draft: SettingsFormData): SettingsPatch {
  const advanced: AdvancedSettingsPatch = {};
  for (const key of Object.keys(snapshot.advanced) as Array<keyof SettingsSnapshot["advanced"]>) {
    if (snapshot.advanced[key] !== draft.advanced[key]) Object.assign(advanced, { [key]: draft.advanced[key] });
  }
  const models: ModelChanges = {};
  for (const model of draft.models) {
    const previous = snapshot.models.find(item => item.id === model.id);
    if (!previous) {
      if (model.credentialEdit.action === "keep") throw new Error("新模型需要明确填写或留空密钥。");
      (models.create ??= []).push({ id: model.id, provider: model.provider, base_url: model.base_url, model: model.model,
        effort: model.effort, model_context_window: model.model_context_window,
        model_auto_compact_token_limit: model.model_auto_compact_token_limit, credential: model.credentialEdit });
      continue;
    }
    const patch: ModelFieldsPatch = {};
    for (const key of modelFields) if (model[key] !== previous[key]) Object.assign(patch, { [key]: model[key] });
    if (model.credentialEdit.action !== "keep") patch.credential = model.credentialEdit;
    if (Object.keys(patch).length) (models.update ??= []).push({ id: model.id, patch });
  }
  const removed = draft.removals.filter(item => snapshot.models.some(model => model.id === item.id));
  if (removed.length) models.remove = structuredClone(removed);
  return { ...(Object.keys(advanced).length ? { advanced } : {}),
    ...(Object.keys(models).length ? { models } : {}),
    ...(draft.streaming_enabled !== snapshot.streaming_enabled ? { streaming_enabled: draft.streaming_enabled } : {}) };
}
/** Retire only submitted values that have not changed again while saving. */
export function acceptSettingsDraft(current: SettingsFormData, submitted: SettingsFormData, snapshot: SettingsSnapshot): SettingsFormData {
  const next = settingsDraft(snapshot);
  for (const key of Object.keys(next.advanced) as Array<keyof SettingsSnapshot["advanced"]>) {
    if (current.advanced[key] !== submitted.advanced[key]) Object.assign(next.advanced, { [key]: current.advanced[key] });
  }
  if (current.streaming_enabled !== submitted.streaming_enabled) next.streaming_enabled = current.streaming_enabled;
  next.models = next.models.map(model => {
    const editing = current.models.find(item => item.id === model.id), sent = submitted.models.find(item => item.id === model.id);
    if (!editing || !sent) return editing ?? model;
    const merged: ModelRegistrationFormData = { ...model };
    for (const key of modelFields) if (editing[key] !== sent[key]) Object.assign(merged, { [key]: editing[key] });
    if (!settingsEqual(editing.credentialEdit, sent.credentialEdit)) merged.credentialEdit = structuredClone(editing.credentialEdit);
    return merged;
  });
  // Models/removals entered after the submitted draft remain queued for their own transaction.
  next.models.push(...current.models.filter(model => !submitted.models.some(item => item.id === model.id) && !next.models.some(item => item.id === model.id)));
  next.removals = current.removals.filter(item => !submitted.removals.some(sent => settingsEqual(sent, item)));
  next.models = next.models.filter(model => !next.removals.some(item => item.id === model.id));
  return next;
}
/** Drop replacement values from messages before displaying a transport/provider failure. */
export function safeSettingsError(error: unknown, draft?: SettingsFormData): string {
  let message = error instanceof Error ? error.message : String(error);
  for (const model of draft?.models ?? []) {
    if (model.credentialEdit.action === "replace" && model.credentialEdit.value) message = message.replaceAll(model.credentialEdit.value, "[密钥已隐藏]");
  }
  return message;
}
