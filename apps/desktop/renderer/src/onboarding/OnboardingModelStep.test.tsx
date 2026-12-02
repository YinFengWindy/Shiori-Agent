import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import { changeInputValue } from "@yinfengwindy/shiori-sdk/testing";
import { mountSettingsComponent } from "../../../../client/src/settings/settingsComponentTestHarness";
import { OnboardingModelStep } from "./OnboardingModelStep";
import { SettingsPage } from "../../../../client/src/settings/SettingsPage";
import { useSettingsController } from "../../../../client/src/settings/SettingsContext";

function ModelSettings() {
  const controller = useSettingsController();
  return <SettingsPage controller={controller} section="models" />;
}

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

test("a first-model draft can be completed in ordinary settings and an uncertain save is only reconciled", async () => {
  const view = await mountSettingsComponent(<OnboardingModelStep onSaved={async () => true} onBusyChange={() => {}} />);
  try {
    await changeInputValue(view.container.querySelector<HTMLInputElement>('[aria-label="模型"]')!, "onboarding-model");
    const id = view.controller.getSnapshot().newModel!.id;
    await view.render(<ModelSettings />);
    await changeInputValue(view.container.querySelector<HTMLInputElement>('[aria-label="上下文窗口"]')!, "128000");
    const save = Array.from(view.container.querySelectorAll<HTMLButtonElement>("button")).find(button => button.textContent === "保存模型");
    assert.ok(save, "ordinary settings must offer completion of its retained explicit draft");
    assert.equal(save.disabled, false);
    assert.equal(view.pending.length, 0);
    await act(() => save.click());
    const apply = await view.next("settings.apply");
    const model = view.controller.getSnapshot().draft!.models.find(item => item.id === id)!;
    assert.deepEqual(apply.payload.patch, { models: { create: [{ id, provider: model.provider, base_url: model.base_url, model: "onboarding-model",
      effort: "none", model_context_window: 128000, model_auto_compact_token_limit: null, credential: { action: "clear" } }] } });
    await act(() => apply.reject(new Error("response lost")));
    await view.render(null);
    await view.render(<ModelSettings />);
    assert.equal(view.pending.length, 0);
    assert.equal(view.controller.getSnapshot().savePhase, "unknown");
    await act(() => view.container.querySelector<HTMLButtonElement>('[aria-label="确认保存结果"]')!.click());
    const query = await view.next("settings.operation");
    assert.deepEqual(query.payload, { operation_id: apply.payload.operation_id, expected_epoch: "epoch" });
    await act(() => query.ok({ found: true, operation_id: apply.payload.operation_id, result: { epoch: "epoch", generation: 2, changed: true } }));
    const read = await view.next("settings.read");
    await act(() => read.ok({ ...view.snapshot, generation: 2, models: [{ id, provider: model.provider, base_url: model.base_url,
      model: model.model, effort: model.effort, model_context_window: 128000, model_auto_compact_token_limit: null,
      credential: { kind: "empty", configured: false, available: false } }] }));
    assert.equal(view.controller.getSnapshot().snapshot?.models[0].id, id);
    assert.equal(view.controller.getSnapshot().savePhase, "idle");
    assert.equal(view.controller.dirty(), false);
    assert.equal(view.pending.length, 0);
    assert.doesNotMatch(view.container.textContent ?? "", /未保存/);
  } finally { await view.cleanup(); }
});
