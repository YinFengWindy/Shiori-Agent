import assert from "node:assert/strict";
import { it } from "node:test";
import { act } from "react";
import { chooseSelectOption } from "@yinfengwindy/shiori-sdk/testing";
import { createModelRegistration } from "./modelRegistration";
import { mountSettingsComponent } from "../../../../client/src/settings/settingsComponentTestHarness";
import type { ModelConnectionTestOutcome } from "../../../../client/src/settings/modelConnectionTest";
import type { ModelRegistrationFormData } from "../../../../client/src/settings/settingsPageTypes";

const initial = { ...createModelRegistration(), model: "test-model", base_url: "https://example.test", credentialEdit: { action: "replace" as const, value: "key" } };
async function mountFields(onConnectionTested?: (outcome: ModelConnectionTestOutcome) => void) {
  const view = await mountSettingsComponent(null);
  const { ModelRegistrationFields } = await import("./ModelRegistrationFields");
  const state: { registration: ModelRegistrationFormData } = { registration: initial };
  const render = () => view.render(<ModelRegistrationFields compact onConnectionTested={onConnectionTested} registration={state.registration}
    onChange={mutate => { state.registration = mutate(state.registration); void render(); }} />);
  await render();
  return { view, state };
}

it("model fields change effort with Chinese labels while preserving the connection", async () => {
  const { view, state } = await mountFields();
  try {
    await chooseSelectOption("思考强度", "最高");
    assert.deepEqual(state.registration, { ...initial, effort: "max" });
  } finally { await view.cleanup(); }
});
it("model fields fill a preset and retain the draft key while switching custom mode", async () => {
  const { view, state } = await mountFields();
  try {
    assert.ok(document.querySelector('[aria-label="服务商标识"]'));
    await chooseSelectOption("服务商", "DeepSeek");
    assert.deepEqual(state.registration, { ...initial, provider: "deepseek", base_url: "https://api.deepseek.com" });
    assert.equal(document.querySelector('[aria-label="服务商标识"]'), null);
    await chooseSelectOption("服务商", "自定义");
    assert.ok(document.querySelector('[aria-label="服务商标识"]'));
  } finally { await view.cleanup(); }
});
it("model fields probe unsaved credential intent and show scrubbed failure with folded details", async () => {
  const outcomes: ModelConnectionTestOutcome[] = [];
  const { view } = await mountFields(outcome => outcomes.push(outcome));
  try {
    const test = Array.from(view.container.querySelectorAll('button')).find(button => button.textContent === "测试连接")!;
    await act(() => test.click());
    const request = await view.next("models.test");
    assert.deepEqual(request.payload, { provider: initial.provider, base_url: initial.base_url, model: initial.model, credential: { action: "replace", value: "key" } });
    await act(() => request.ok({ ok: false, code: "credentials", message: "密钥未通过验证，请检查模型密钥", detail: "AuthenticationError: 401" }));
    assert.match(view.container.querySelector('[role="status"]')?.textContent ?? "", /密钥未通过验证/);
    const details = view.container.querySelector('details')!;
    assert.equal(details.open, false);
    await act(() => details.querySelector('summary')!.click());
    assert.equal(details.open, true);
    assert.match(details.textContent ?? "", /AuthenticationError: 401/);
    assert.deepEqual(outcomes, [{ status: "failure", message: "密钥未通过验证，请检查模型密钥", detail: "AuthenticationError: 401" }]);
    assert.equal(view.pending.some(call => call.method === "settings.apply"), false);
  } finally { await view.cleanup(); }
});
