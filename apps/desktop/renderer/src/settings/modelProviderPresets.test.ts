import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ModelRegistrationFormData } from "../../../../client/src/settings/settingsPageTypes";
import { applyProviderPreset, customProviderPresetId, findProviderPreset, modelProviderOptions, modelProviderPresets } from "./modelProviderPresets";
import { createModelRegistration } from "./modelRegistration";

const draft: ModelRegistrationFormData = { ...createModelRegistration(), id: "r", provider: "", base_url: "", credentialEdit: { action: "replace", value: "key" }, model: "m", effort: "high" };

describe("model provider presets", () => {
  it("fills provider and base URL while keeping the key, model and effort", () => {
    assert.deepEqual(applyProviderPreset(draft, "deepseek"), { ...draft, provider: "deepseek", base_url: "https://api.deepseek.com" });
  });

  it("recognises a saved registration regardless of case and trailing slash", () => {
    assert.equal(findProviderPreset({ provider: "DashScope", base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1/" })?.id, "dashscope");
  });

  it("treats a known provider on another endpoint as custom", () => {
    assert.equal(findProviderPreset({ provider: "openai", base_url: "https://proxy.example/v1" }), undefined);
    assert.equal(findProviderPreset({ provider: "openai", base_url: "" }), undefined);
  });

  it("leaves the registration untouched for the custom choice", () => {
    assert.equal(applyProviderPreset(draft, customProviderPresetId), draft);
  });

  it("offers every preset with a unique id and the custom entry last", () => {
    assert.equal(new Set(modelProviderPresets.map((preset) => preset.id)).size, modelProviderPresets.length);
    assert.deepEqual(modelProviderOptions.at(-1), { value: customProviderPresetId, label: "自定义" });
    for (const preset of modelProviderPresets) assert.match(preset.base_url, /^https?:\/\/[^/]+/);
  });
});
