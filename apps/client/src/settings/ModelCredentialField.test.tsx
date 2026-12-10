import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { changeInputValue } from "@yinfengwindy/shiori-sdk/testing";
import { deferred, testHost } from "../roles/roleTestHarness";
import { ModelsSettingsSection } from "./ModelsSettingsSection";
import { mountSettingsComponent } from "./settingsComponentTestHarness";
import { testSettings } from "./settingsTestHarness";
import type { ClientModelRegistration } from "../api/responses.generated";

const model: ClientModelRegistration = { id: "primary", provider: "openai", base_url: "https://example.invalid", model: "demo",
  model_context_window: 4096, model_auto_compact_token_limit: null, effort: "none", credential: { kind: "reference", configured: true, available: true } };
const snapshot = { ...testSettings(), models: [model, { ...model, id: "second" }] };

// Exercise the shared field through the actual settings owner, including the snapshot used by autosave.
test("desktop reads only the open model and a late response never replaces another model's field", async () => {
  const first = deferred<string>(), second = deferred<string>(), reads: string[] = [];
  const host = testHost({ readModelCredential: async request => {
    reads.push(request.id);
    return request.id === model.id ? first.promise : second.promise;
  } });
  const view = await mountSettingsComponent(<ModelsSettingsSection />, undefined, snapshot, host);
  try {
    const input = () => view.container.querySelector<HTMLInputElement>('[aria-label="API Key"]')!;
    assert.deepEqual(reads, []);
    await act(() => view.controller.selectModel(model.id));
    await act(() => view.controller.selectModel("second"));
    await act(() => second.resolve("${SECOND_TEST_KEY}"));
    await act(() => first.resolve("synthetic-first-key"));
    assert.deepEqual(reads, [model.id, "second"]);
    assert.equal(input().value, "${SECOND_TEST_KEY}");
    assert.equal(input().type, "password");
    assert.equal(JSON.stringify(view.controller.getSnapshot()).includes("SECOND_TEST_KEY"), false);
    assert.equal(view.controller.dirty(), false);
    await changeInputValue(input(), "new-test-value");
    await changeInputValue(input(), "${SECOND_TEST_KEY}");
    assert.equal(view.controller.dirty(), false);
    await changeInputValue(input(), "");
    assert.deepEqual(view.controller.getSnapshot().draft?.models[1].credentialEdit, { action: "clear" });
  } finally { await view.cleanup(); }
});

test("remote credential stays private on focus and blur and a deliberate deletion clears the stored field", async () => {
  const view = await mountSettingsComponent(<ModelsSettingsSection />, undefined, snapshot);
  try {
    await act(() => view.controller.selectModel(model.id));
    const input = view.container.querySelector<HTMLInputElement>('[aria-label="API Key"]')!;
    assert.equal(input.value, "");
    assert.ok(input.placeholder);
    await act(() => { input.focus(); input.select(); input.blur(); });
    assert.equal(view.controller.dirty(), false);
    await act(() => { input.focus(); input.select(); input.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true, cancelable: true })); });
    const edit = () => view.controller.getSnapshot().draft?.models[0].credentialEdit;
    assert.deepEqual(edit(), { action: "clear" });
    await changeInputValue(input, "${NEW_TEST_KEY}");
    await act(() => view.container.querySelector<HTMLButtonElement>('[aria-label="显示密钥"]')!.click());
    assert.equal(input.type, "text");
    assert.equal(input.value, "${NEW_TEST_KEY}");
    assert.deepEqual(edit(), { action: "replace", value: "${NEW_TEST_KEY}" });
  } finally { await view.cleanup(); }
});
