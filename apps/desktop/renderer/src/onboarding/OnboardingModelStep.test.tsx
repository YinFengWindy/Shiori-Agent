import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import { changeInputValue } from "@yinfengwindy/shiori-sdk/testing";
import { mountSettingsComponent } from "../../../../client/src/settings/settingsComponentTestHarness";
import { OnboardingModelStep } from "./OnboardingModelStep";

test("first-model onboarding shares its pending save and continues without resubmitting after a post-save failure", async () => {
  let continuations = 0;
  const view = await mountSettingsComponent(<OnboardingModelStep onSaved={async () => {
    if (++continuations === 1) throw new Error("next step offline");
    return true;
  }} onBusyChange={() => {}} />);
  try {
    await changeInputValue(view.container.querySelector<HTMLInputElement>('[aria-label="模型"]')!, "first-model");
    await changeInputValue(view.container.querySelector<HTMLInputElement>('[aria-label="上下文窗口"]')!, "10000");
    assert.equal(view.pending.length, 0);
    await act(() => view.container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    const apply = await view.next("settings.apply");
    const model = view.controller.getSnapshot().draft!.models[0];
    assert.deepEqual(apply.payload.patch, { models: { create: [{ id: model.id, provider: model.provider, base_url: model.base_url, model: "first-model",
      effort: "none", model_context_window: 10000, model_auto_compact_token_limit: null, credential: { action: "clear" } }] } });
    await act(() => apply.ok({ epoch: "epoch", generation: 2, changed: true }));
    const read = await view.next("settings.read");
    await act(() => read.ok({ ...view.snapshot, generation: 2, models: [{ id: model.id, provider: model.provider, base_url: model.base_url,
      model: model.model, effort: model.effort, model_context_window: 10000, model_auto_compact_token_limit: null, credential: { kind: "empty", configured: false, available: false } }] }));
    assert.match(view.container.textContent ?? "", /next step offline/);
    assert.equal(view.container.querySelector('fieldset')?.disabled, true);
    await act(() => view.container.querySelector<HTMLButtonElement>('button[type="submit"]')!.click());
    assert.equal(continuations, 2);
    assert.equal(view.pending.some(request => request.method === "settings.apply"), false);
    assert.equal(view.controller.getSnapshot().snapshot?.models[0].id, model.id);
  } finally { await view.cleanup(); }
});
