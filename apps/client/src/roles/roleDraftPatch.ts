import type { ClientRequestMap, RoleFieldsPatch, RoleRuntimePatch } from "../api/requests.generated";
import type { RoleFormState, RoleProfileDraft } from "./types";
/** Field equality is used only for plain role drafts, never opaque resource state. */
export function roleValueEqual(a: unknown, b: unknown) { return JSON.stringify(a) === JSON.stringify(b); }
/** Merge unchanged fields while retaining local typing, including per-field character edits. */
export function mergeRoleDraft(current: RoleFormState, before: RoleFormState, next: RoleFormState): RoleFormState {
    const merged = { ...current };
    for (const key of Object.keys(next) as Array<keyof RoleFormState>)
        if (key !== "profile" && key !== "pluginSettings" && key !== "moodIllustrationBindings" && roleValueEqual(current[key], before[key]))
            Object.assign(merged, { [key]: next[key] });
    const character = { ...current.profile?.character };
    for (const key of Object.keys(next.profile?.character ?? {}) as Array<keyof NonNullable<RoleProfileDraft["character"]>>) {
        if (roleValueEqual(current.profile?.character?.[key], before.profile?.character?.[key]))
            character[key] = next.profile?.character?.[key];
    }
    const bindings = { ...current.moodIllustrationBindings };
    for (const key of new Set([...Object.keys(before.moodIllustrationBindings), ...Object.keys(next.moodIllustrationBindings)]))
        if (current.moodIllustrationBindings[key] === before.moodIllustrationBindings[key]) {
            if (next.moodIllustrationBindings[key] === undefined)
                delete bindings[key];
            else
                bindings[key] = next.moodIllustrationBindings[key];
        }
    merged.moodIllustrationBindings = bindings;
    merged.profile = { ...next.profile, character };
    return merged;
}
/** Produce only edited host fields, leaving concurrent disjoint writes untouched. */
export function roleDraftPatch(roleId: string, before: RoleFormState, draft: RoleFormState): ClientRequestMap["roles.update"] {
    const fields: RoleFieldsPatch = {}, runtime: RoleRuntimePatch = {};
    if (draft.name !== before.name)
        fields.name = draft.name;
    if (draft.description !== before.description)
        fields.description = draft.description;
    const character: NonNullable<RoleFieldsPatch["profile"]>["character"] = {};
    for (const key of Object.keys(draft.profile?.character ?? {}) as Array<keyof NonNullable<RoleProfileDraft["character"]>>)
        if (draft.profile?.character?.[key] !== before.profile?.character?.[key])
            character[key] = draft.profile?.character?.[key];
    if (Object.keys(character).length)
        fields.profile = { character };
    else if (draft.systemPrompt !== before.systemPrompt)
        fields.system_prompt = draft.systemPrompt;
    if (draft.nsfwMemoryEnabled !== before.nsfwMemoryEnabled)
        runtime.nsfw_memory_enabled = draft.nsfwMemoryEnabled;
    if (draft.naturalChatEnabled !== before.naturalChatEnabled)
        runtime.natural_chat_enabled = draft.naturalChatEnabled;
    if (!roleValueEqual(draft.moodCatalog, before.moodCatalog))
        runtime.mood_catalog = draft.moodCatalog;
    if (draft.defaultMood !== before.defaultMood)
        runtime.default_mood = draft.defaultMood;
    const bindings: Record<string, string | null> = {};
    for (const key of new Set([...Object.keys(before.moodIllustrationBindings), ...Object.keys(draft.moodIllustrationBindings)]))
        if (before.moodIllustrationBindings[key] !== draft.moodIllustrationBindings[key])
            bindings[key] = draft.moodIllustrationBindings[key] ?? null;
    if (Object.keys(bindings).length)
        runtime.mood_illustration_bindings = bindings;
    return { role_id: roleId, ...(Object.keys(fields).length ? { fields } : {}), ...(Object.keys(runtime).length ? { runtime_patch: runtime } : {}), ...(draft.avatarSource ? { avatar_attachment_id: draft.avatarSource } : {}) };
}
/** Whether a host draft contains edits that would change persisted fields. */
export function hostRoleDraftDirty(before: RoleFormState, draft: RoleFormState) { return Object.keys(roleDraftPatch("role", before, draft)).length > 1; }
