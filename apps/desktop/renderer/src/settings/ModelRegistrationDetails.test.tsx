import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ModelRegistrationDetails } from "./ModelRegistrationDetails";
import { createModelRegistration } from "./modelRegistration";
import { mountSettingsComponent } from "../../../../client/src/settings/settingsComponentTestHarness";

describe("ModelRegistrationDetails", () => {
  it("renders navigation, deletion and editable registration fields without hydrating a stored key", async () => {
    const model = { ...createModelRegistration(), model: "gpt-agent", base_url: "https://agent.example", effort: "high" as const };
    const view = await mountSettingsComponent(<ModelRegistrationDetails registration={model} canDelete onBack={() => undefined}
      onChange={() => undefined} onDelete={() => undefined} />);
    try {
      assert.ok(view.container.querySelector('[aria-label="返回模型注册列表"]'));
      assert.ok(view.container.querySelector('[aria-label="删除模型注册"]'));
      assert.equal(view.container.querySelector<HTMLInputElement>('[aria-label="模型"]')?.value, "gpt-agent");
      assert.equal(view.container.querySelector<HTMLInputElement>('[aria-label="Base URL"]')?.value, "https://agent.example");
      assert.equal(view.container.querySelector('[aria-label="API Key"]'), null);
      assert.ok(view.container.querySelector('[aria-label="密钥处理"]'));
      assert.match(view.container.textContent ?? "", /高/);
    } finally { await view.cleanup(); }
  });
});
