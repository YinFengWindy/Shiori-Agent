import type { ModelRegistrationFormData } from "./settingsPageTypes";

/**
 * A known OpenAI-compatible Chat Completions endpoint. The backend talks to
 * every registration through the OpenAI client, and only reads `provider` to
 * pick a request strategy (DeepSeek / DashScope thinking switches), so a preset
 * is just a provider id plus the base URL that client needs.
 */
export type ModelProviderPreset = {
  id: string;
  label: string;
  provider: string;
  base_url: string;
  /** Example model id shown as the model field placeholder. */
  modelHint: string;
};

/** Selection value for a hand-entered provider and base URL. */
export const customProviderPresetId = "custom";

/** Presets offered by the provider select, all verified to speak Chat Completions. */
export const modelProviderPresets: ReadonlyArray<ModelProviderPreset> = [
  { id: "openai", label: "OpenAI", provider: "openai", base_url: "https://api.openai.com/v1", modelHint: "gpt-4.1-mini" },
  { id: "deepseek", label: "DeepSeek", provider: "deepseek", base_url: "https://api.deepseek.com", modelHint: "deepseek-chat" },
  { id: "dashscope", label: "阿里云百炼", provider: "dashscope", base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1", modelHint: "qwen-plus" },
  { id: "moonshot", label: "月之暗面 Kimi", provider: "moonshot", base_url: "https://api.moonshot.cn/v1", modelHint: "kimi-k2-0905-preview" },
  { id: "zhipu", label: "智谱 GLM", provider: "zhipu", base_url: "https://open.bigmodel.cn/api/paas/v4", modelHint: "glm-4.5" },
  { id: "siliconflow", label: "硅基流动", provider: "siliconflow", base_url: "https://api.siliconflow.cn/v1", modelHint: "Qwen/Qwen3-32B" },
  { id: "openrouter", label: "OpenRouter", provider: "openrouter", base_url: "https://openrouter.ai/api/v1", modelHint: "openai/gpt-4.1-mini" },
  { id: "ollama", label: "Ollama（本地）", provider: "ollama", base_url: "http://localhost:11434/v1", modelHint: "qwen3:8b" },
];

/** Options for the provider select: every preset, then the custom entry last. */
export const modelProviderOptions: ReadonlyArray<{ value: string; label: string }> = [
  ...modelProviderPresets.map((preset) => ({ value: preset.id, label: preset.label })),
  { value: customProviderPresetId, label: "自定义" },
];

function normalizeBaseUrl(value: string) {
  return value.trim().replace(/\/+$/, "").toLowerCase();
}

/** Finds the preset a registration currently matches exactly, if any. */
export function findProviderPreset(registration: Pick<ModelRegistrationFormData, "provider" | "base_url">) {
  const provider = registration.provider.trim().toLowerCase();
  const base_url = normalizeBaseUrl(registration.base_url);
  return modelProviderPresets.find((preset) => preset.provider === provider && normalizeBaseUrl(preset.base_url) === base_url);
}

/** Fills provider and base URL from a preset; other fields, including the key, are kept. */
export function applyProviderPreset(registration: ModelRegistrationFormData, presetId: string): ModelRegistrationFormData {
  const preset = modelProviderPresets.find((item) => item.id === presetId);
  if (!preset) return registration;
  return { ...registration, provider: preset.provider, base_url: preset.base_url };
}
