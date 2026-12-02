import type { ClientResource, ClientRole } from "../../../../../client/src/api/responses.generated";

/** Complete wire-role fixture for tests of actual host callers. */
export function clientRoleFixture(overrides: Partial<ClientRole> = {}): ClientRole {
  return { id: "mira", name: "Mira", description: "", system_prompt: "rules", background: "", memory_init_state: {},
    profile: { version: 1, character: { profile: "", personality: "", behavior_rules: "rules", response_constraints: "", nickname: "" } },
    runtime_config: {}, plugin_state: {}, avatar: null, avatar_abs: null, chat_background: null, chat_background_abs: null,
    illustrations: [], illustrations_abs: [], asset_categories: [], asset_category_bindings: {}, created_at: "", updated_at: "", ...overrides };
}

/** Resource identity is explicit and independent of a path extension. */
export function roleImageFixture(id: string): ClientResource {
  return { id, name: "portrait.png", kind: "image", mime_type: "image/png", size_bytes: 10,
    availability: "available", source_id: null, url: `shiori-asset://resource/${id}`, version: "1" };
}
