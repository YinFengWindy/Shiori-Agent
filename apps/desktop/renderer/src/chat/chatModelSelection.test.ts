/// <reference types="node" />

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ClientResponseMap } from "../../../../client/src/api/responses.generated";
import { clientRoleFixture } from "../shared/testing/clientRoles";
import { selectionFromRole } from "./chatModelSelection.js";

const registrations: ClientResponseMap["roles.modelOptions"]["registrations"] = [
  { id: "chat", model: "gpt-chat", effort: "none" },
  { id: "vision", model: "gpt-vision", effort: "high" },
];

function role(runtimeConfig: Record<string, unknown>) {
  return clientRoleFixture({ runtime_config: runtimeConfig });
}

describe("chat model selection", () => {
  it("falls back to the selected registration effort and preserves role overrides", () => {
    const fallback = selectionFromRole(role({ dialogue_model_registration_id: "vision" }), registrations);
    assert.equal(fallback.dialogueEffort, "high");
    assert.equal(fallback.visualEffort, "high");

    const invalidOverride = selectionFromRole(role({
      dialogue_model_registration_id: "vision",
      dialogue_model_effort: "invalid",
    }), registrations);
    assert.equal(invalidOverride.dialogueEffort, "high");

    const override = selectionFromRole(role({
      dialogue_model_registration_id: "chat",
      dialogue_model_effort: "max",
      visual_model_effort: "low",
    }), registrations);
    assert.equal(override.dialogueEffort, "max");
    assert.equal(override.visualEffort, "low");
  });

});
