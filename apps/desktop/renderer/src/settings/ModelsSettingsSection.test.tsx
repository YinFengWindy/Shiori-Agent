import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { act } from "react";
import { changeInputValue } from "@yinfengwindy/shiori-sdk/testing";
import { ModelsSettingsSection } from "./ModelsSettingsSection";
import { mountSettingsComponent } from "../../../../client/src/settings/settingsComponentTestHarness";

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
});
