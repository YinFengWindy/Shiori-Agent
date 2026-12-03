import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { act } from "react";
import { changeInputValue } from "@yinfengwindy/shiori-sdk/testing";
import { ModelsSettingsSection } from "./ModelsSettingsSection";
import { mountSettingsComponent } from "../../../../client/src/settings/settingsComponentTestHarness";
import { testSettings } from "../../../../client/src/settings/settingsTestHarness";

async function mountCatalog() {
  const view = await mountSettingsComponent(<ModelsSettingsSection />);
  const button = (label: string) => Array.from(view.container.querySelectorAll<HTMLButtonElement>("button"))
    .find(element => element.textContent?.includes(label) || element.getAttribute("aria-label") === label)!;
  return { view, button };
}

describe("ModelsSettingsSection 添加模型", () => {
  it("keeps an unfinished entry outside autosave and preserves it across Back and page unmount", async () => {
    const { view, button } = await mountCatalog();
    try {
      await act(() => button("添加模型").click());
      await changeInputValue(view.container.querySelector<HTMLInputElement>('[aria-label="模型"]')!, "draft-model");
      assert.equal(view.controller.getSnapshot().draft?.models.length, 0);
      assert.equal(view.pending.length, 0);
      await act(() => button("返回模型注册列表").click());
      assert.match(view.container.textContent ?? "", /0 个模型/);
      await view.render(null);
      await view.render(<ModelsSettingsSection />);
      await act(() => button("添加模型").click());
      assert.equal(view.container.querySelector<HTMLInputElement>('[aria-label="模型"]')?.value, "draft-model");
      await changeInputValue(view.container.querySelector<HTMLInputElement>('[aria-label="上下文窗口"]')!, "128000");
      assert.deepEqual(view.controller.getSnapshot().draft?.models.map(model => [model.provider, model.model]), [["openai", "draft-model"]]);
      assert.equal(view.controller.getSnapshot().newModel, null);
      assert.doesNotMatch(view.container.textContent ?? "", /未保存/);
    } finally { await view.cleanup(); }
  });
  it("explicitly discards an unfinished model without changing saved settings", async () => {
    const { view, button } = await mountCatalog();
    try {
      await act(() => button("添加模型").click());
      await act(() => button("放弃新模型").click());
      assert.equal(view.controller.getSnapshot().newModel, null);
      assert.equal(view.controller.getSnapshot().draft?.models.length, 0);
      assert.equal(view.pending.length, 0);
    } finally { await view.cleanup(); }
  });
  it("deletes the selected saved model through confirmation while retaining an unrelated unfinished draft", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const snapshot = testSettings();
    const savedId = crypto.randomUUID();
    snapshot.models = [{ id: savedId, provider: "openai", base_url: "https://example.com/v1", model: "existing-model", effort: "none",
      model_context_window: 10000, model_auto_compact_token_limit: null, credential: { kind: "empty", configured: false, available: false } }];
    const view = await mountSettingsComponent(<ModelsSettingsSection />, undefined, snapshot);
    const button = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
      .find(element => element.textContent === label || element.getAttribute("aria-label") === label);
    try {
      await act(() => button("添加模型")!.click());
      await changeInputValue(view.container.querySelector<HTMLInputElement>('[aria-label="模型"]')!, "unfinished-model");
      const unfinished = structuredClone(view.controller.getSnapshot().newModel);
      await act(() => button("返回模型注册列表")!.click());
      const existing = Array.from(view.container.querySelectorAll<HTMLButtonElement>("button"))
        .find(element => element.textContent?.includes("existing-model"));
      await act(() => existing!.click());
      const remove = button("删除模型注册");
      assert.ok(remove, "the saved detail must keep its saved-model deletion action");
      await act(() => remove.click());
      const plan = await view.next("models.removalPlan");
      assert.deepEqual(plan.payload, { id: savedId });
      await act(() => plan.ok({ epoch: "epoch", generation: 1, id: savedId,
        references: [{ role_id: "joye", role_name: "Joye", slot: "dialogue" }] }));
      assert.match(document.querySelector('[role="dialog"]')?.textContent ?? "", /Joye/);
      await act(() => button("删除")!.click());
      await act(() => t.mock.timers.tick(400));
      const apply = await view.next("settings.apply");
      assert.deepEqual(apply.payload.patch, { models: { remove: [{ id: savedId, confirmed_references: [{ role_id: "joye", slot: "dialogue" }] }] } });
      await act(() => apply.ok({ epoch: "epoch", generation: 2, changed: true }));
      const read = await view.next("settings.read");
      await act(() => read.ok({ ...snapshot, generation: 2, models: [] }));
      assert.deepEqual(view.controller.getSnapshot().newModel, unfinished);
      assert.equal(view.controller.getSnapshot().snapshot?.models.length, 0);
      await act(() => button("添加模型")!.click());
      assert.equal(view.container.querySelector<HTMLInputElement>('[aria-label="模型"]')?.value, "unfinished-model");
    } finally { await view.cleanup(); }
  });
});
