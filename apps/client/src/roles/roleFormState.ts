import type { ClientRole } from "../api/responses.generated";
import type { RoleFormState, NewRoleFormState, PluginRoleDrafts } from "./types";
import { readRoleMoodConfig } from "./roleMoodConfig";
/** Empty creation state shared by onboarding and normal role creation. */
export function createEmptyNewRoleForm(): NewRoleFormState { return { name: "", description: "", systemPrompt: "", profile: { character: { profile: "", personality: "", behavior_rules: "", response_constraints: "", nickname: "" } } }; }
/** Empty editor state while no role is selected. */
export function createEmptyRoleForm(): RoleFormState { return { ...createEmptyNewRoleForm(), nsfwMemoryEnabled: false, naturalChatEnabled: false, pluginSettings: {}, avatarSource: "", illustrationSources: [], removedIllustrations: [], moodCatalog: ["平静"], defaultMood: "平静", moodIllustrationBindings: {} }; }
/** Read host fields from the authoritative role; plugins supply their own drafts. */
export function createRoleFormFromRole(role: ClientRole, pluginSettings: PluginRoleDrafts = {}): RoleFormState {
    return { ...createEmptyRoleForm(), name: role.name, description: role.description, systemPrompt: role.system_prompt, profile: structuredClone(role.profile), nsfwMemoryEnabled: Boolean(role.runtime_config.nsfw_memory_enabled), naturalChatEnabled: role.runtime_config.natural_chat_enabled === true, pluginSettings, ...readRoleMoodConfig(role) };
}
