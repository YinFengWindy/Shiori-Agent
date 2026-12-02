import type { ModelRegistrationFormData, SettingsFormData } from "./settingsPageTypes";
type ModelCapacity = Pick<ModelRegistrationFormData, "model_context_window" | "model_auto_compact_token_limit">;
/** Existing capacity rules shared by model creation, editing and probing. */
export function modelCapacityErrors({ model_context_window: window, model_auto_compact_token_limit: limit }: ModelCapacity) {
  const errors: Partial<Record<keyof ModelCapacity, string>> = {};
  const validWindow = window !== null && Number.isSafeInteger(window) && window > 0;
  if (window !== null && !validWindow) errors.model_context_window = "上下文窗口必须是正整数";
  if (limit !== null) {
    if (!Number.isSafeInteger(limit) || limit <= 0) errors.model_auto_compact_token_limit = "自动压缩阈值必须是正整数";
    else if (validWindow && limit >= window) errors.model_auto_compact_token_limit = "自动压缩阈值必须小于上下文窗口";
  }
  return errors;
}
/** First invalid capacity, without exposing connection credentials. */
export function modelCapacityError(model: ModelCapacity) {
  const errors = modelCapacityErrors(model);
  return errors.model_context_window ?? errors.model_auto_compact_token_limit ?? null;
}
/** Preserve validation before submitting the actual transaction. */
export function settingsValidationError(draft: SettingsFormData) {
  if (!Number.isSafeInteger(draft.advanced.max_tokens) || draft.advanced.max_tokens <= 0) return "单次回复长度上限必须是正整数";
  if (!Number.isSafeInteger(draft.advanced.max_iterations) || draft.advanced.max_iterations < 0) return "单次任务最多步数必须是非负整数，0 表示不限步数";
  if (!Number.isSafeInteger(draft.advanced.safety_margin_tokens) || draft.advanced.safety_margin_tokens < 0) return "输入安全余量必须是非负整数";
  if (!(draft.advanced.target_ratio > 0 && draft.advanced.target_ratio < draft.advanced.trigger_ratio && draft.advanced.trigger_ratio < 1)) return "上下文比例须满足：0 < 目标比例 < 触发比例 < 1";
  if (!Number.isSafeInteger(draft.advanced.summary_token_limit) || draft.advanced.summary_token_limit <= 0) return "工作摘要 token 上限必须是正整数";
  if (!Number.isSafeInteger(draft.advanced.compaction_retained_turns) || draft.advanced.compaction_retained_turns < 0) return "压缩后保留原文轮数必须是非负整数";
  for (const model of draft.models) {
    const invalid = modelCapacityError(model);
    if (invalid) return invalid;
    if (model.credentialEdit.action === "replace" && !model.credentialEdit.value.trim()) return "请输入新的 API Key，或选择保留或清除密钥。";
  }
  return null;
}
