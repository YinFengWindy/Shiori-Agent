import type { ClientRequestMap } from "../api/requests.generated";
import type { NewRoleFormState } from "./types";
/** Preserve structured-profile validation and imported-avatar omission semantics. */
export function buildRoleCreationRequest(form: NewRoleFormState, roleId: string) {
    const name = form.name.trim();
    const character = form.profile?.character;
    const prompt = character
        ? [character.behavior_rules, character.profile, character.personality, character.response_constraints].find(text => text?.trim())?.trim() ?? ""
        : form.systemPrompt.trim();
    if (!name || (!form.importId && !prompt))
        throw new Error("角色名称和系统提示词不能为空。");
    if (form.importId) {
        const payload: ClientRequestMap["roles.cardImport.commit"] = {
            import_id: form.importId, role_id: roleId,
            overrides: { name, description: form.description,
                ...(!form.profile ? { system_prompt: prompt } : {}),
                ...(form.profile ? { profile: { character } } : {}),
                ...(form.avatarSource !== undefined ? { avatar_attachment_id: form.avatarSource || null } : {}) },
            emotion_selections: form.emotionSelections ?? {},
        };
        return { method: "roles.cardImport.commit" as const, payload };
    }
    const payload: ClientRequestMap["roles.create"] = {
        role_id: roleId, name, description: form.description, system_prompt: prompt,
        ...(form.profile ? { profile: { character } } : {}),
        ...(form.avatarSource ? { avatar_attachment_id: form.avatarSource } : {}),
    };
    return { method: "roles.create" as const, payload };
}
