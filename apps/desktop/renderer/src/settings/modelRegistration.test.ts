import assert from "node:assert/strict";
import { test } from "node:test";
import { createModelRegistration, hasModelCapacity, isModelRegistrationComplete } from "./modelRegistration";

test("a registration completes with only a valid window; the auto compaction threshold is optional but bounded", () => {
  const draft = { ...createModelRegistration(), model: "same-model" };
  assert.equal(hasModelCapacity(draft), false);
  assert.equal(isModelRegistrationComplete(draft), false);
  assert.equal(isModelRegistrationComplete({ ...draft, model_context_window: 128000 }), true);
  assert.equal(isModelRegistrationComplete({ ...draft, model_context_window: 128000, model_auto_compact_token_limit: 100000 }), true);
  for (const capacities of [
    { model_context_window: 0 },
    { model_context_window: 1.5 },
    { model_context_window: 128000, model_auto_compact_token_limit: 0 },
    { model_context_window: 128000, model_auto_compact_token_limit: 128000 },
    { model_context_window: 128000, model_auto_compact_token_limit: 1.5 },
  ]) {
    assert.equal(hasModelCapacity({ ...draft, ...capacities }), false);
  }
});
