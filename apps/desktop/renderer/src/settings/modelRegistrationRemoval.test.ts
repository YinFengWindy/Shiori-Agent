/// <reference types="node" />

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { describeModelRegistrationRemoval, planModelRegistrationRemoval } from "./modelRegistrationRemoval.js";

const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");

afterEach(() => {
  if (originalWindowDescriptor) {
    Object.defineProperty(globalThis, "window", originalWindowDescriptor);
  } else {
    Reflect.deleteProperty(globalThis, "window");
  }
});

describe("planModelRegistrationRemoval", () => {
  it("returns affected role updates without persisting them", async () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        miraDesktop: {
          invoke: async (request: { method: string; payload: Record<string, unknown> }) => {
            if (request.method === "roles.list") {
              return {
                id: "roles", type: "response", method: request.method,
                payload: {
                  roles: [{
                    id: "role-1",
                    name: "Shiori",
                    description: "", system_prompt: "", background: "",
                    profile: { version: 1, character: { profile: "", personality: "", behavior_rules: "", response_constraints: "", nickname: "" } },
                    memory_init_state: {}, plugin_state: {}, avatar: null, avatar_abs: null,
                    chat_background: null, chat_background_abs: null, illustrations: [], illustrations_abs: [],
                    asset_categories: [], asset_category_bindings: {}, created_at: "", updated_at: "",
                    runtime_config: {
                      dialogue_model_registration_id: "registration-1",
                      visual_model_registration_id: "registration-1",
                      unrelated_setting: "must remain owned by the role",
                    },
                  }],
                },
                error: null,
              };
            }
            throw new Error(`unexpected ${request.method}`);
          },
        },
      },
    });

    const plan = await planModelRegistrationRemoval(
      {
        id: "registration-1",
        provider: "openai",
        model: "gpt-agent",
        baseUrl: "",
        apiKey: "",
        effort: "none",
      },
    );

    assert.deepEqual(plan.affectedRoleNames, ["Shiori"]);
    assert.match(describeModelRegistrationRemoval(plan), /Shiori 将失去所绑定的模型/);
    assert.deepEqual(plan.updates, [{
      roleId: "role-1",
      runtimeConfig: {
        dialogue_model_registration_id: "",
        visual_model_registration_id: "",
      },
    }]);
  });

  it("fails loudly instead of confirming when roles cannot be read", async () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { miraDesktop: { invoke: async () => ({ id: "roles", type: "response", method: "roles.list", payload: {}, error: { code: "bridge_exit", message: "bridge stopped" } }) } },
    });
    await assert.rejects(
      planModelRegistrationRemoval({ id: "r", provider: "openai", model: "m", baseUrl: "", apiKey: "", effort: "none" }),
      /bridge stopped/,
    );
  });
});
