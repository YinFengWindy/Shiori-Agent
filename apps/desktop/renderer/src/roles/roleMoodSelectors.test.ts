import type { ClientRole as RoleRecord } from "../../../../client/src/api/responses.generated";
import { completeTestRole } from "../../../../client/src/roles/roleTestHarness";
/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SessionPayload } from "@yinfengwindy/shiori-sdk";
import type { RoleFormState } from "../shared/types";
import { resolveCurrentMood, resolveCurrentThought, resolveMoodIllustration } from "./roleMoodSelectors";
function createRole(overrides: Partial<RoleRecord> = {}): RoleRecord {
    return completeTestRole({
        id: overrides.id ?? "mira",
        name: overrides.name ?? "Mira",
        description: overrides.description ?? "",
        system_prompt: overrides.system_prompt ?? "prompt",
        runtime_config: overrides.runtime_config ?? {},
        avatar: overrides.avatar ?? null,
        avatar_abs: overrides.avatar_abs ?? null,
        chat_background: overrides.chat_background ?? null,
        chat_background_abs: overrides.chat_background_abs ?? "D:\\bg\\fallback.png",
        illustrations: overrides.illustrations ?? [],
        illustrations_abs: overrides.illustrations_abs ?? ["D:\\bg\\fallback.png"],
        asset_categories: [{ id: "default", name: "默认", allow_role_send: false }],
        asset_category_bindings: {},
        created_at: overrides.created_at ?? "",
        updated_at: overrides.updated_at ?? "",
    });
}
function createRoleForm(overrides: Partial<RoleFormState> = {}): RoleFormState {
    return {
        name: overrides.name ?? "Mira",
        description: overrides.description ?? "",
        systemPrompt: overrides.systemPrompt ?? "prompt",
        nsfwMemoryEnabled: overrides.nsfwMemoryEnabled ?? false,
        naturalChatEnabled: overrides.naturalChatEnabled ?? false,
        pluginSettings: overrides.pluginSettings ?? {},
        avatarSource: overrides.avatarSource ?? "",
        illustrationSources: overrides.illustrationSources ?? [],
        removedIllustrations: overrides.removedIllustrations ?? [],
        moodCatalog: overrides.moodCatalog ?? ["平静", "开心"],
        defaultMood: overrides.defaultMood ?? "平静",
        moodIllustrationBindings: overrides.moodIllustrationBindings ?? {},
    };
}
function createSession(metadata: Record<string, unknown>): SessionPayload {
    return {
        key: "role:mira",
        created_at: "",
        updated_at: "",
        last_consolidated: 0,
        metadata,
        messages: [],
    };
}
describe("roleMoodSelectors", () => {
    it("reads only the core's turn thought, never the affection plugin's snapshot", () => {
        const session = createSession({ current_thought: "我终于放心了。" });
        assert.equal(resolveCurrentThought(session, "mira"), "我终于放心了。");
        delete session.metadata.current_thought;
        (session.metadata as Record<string, unknown>).relationship_snapshot = { role_self_view: "我来自插件快照。" };
        assert.equal(resolveCurrentThought(session, "mira"), "");
    });
    it("ignores stale role session and form data during a chat role switch", () => {
        const session = createSession({ role_id: "mira", current_mood: "开心", current_thought: "我属于Mira。" });
        const role = createRole({ id: "yin", illustrations:["assets/calm.png"], illustrations_abs:["D:/yin/calm.png"], runtime_config: { default_mood: "平静", mood_illustration_bindings: { 平静: "assets/calm.png" } } });
        const roleForm = createRoleForm({ defaultMood: "开心", moodIllustrationBindings: { 平静: "D:/mira/calm.png", 开心: "D:/mira/happy.png" } });
        assert.equal(resolveCurrentThought(session, role.id), "");
        assert.equal(resolveCurrentMood({ activeSession: session, detailRole: role, roleForm, useRoleForm: false }), "平静");
        assert.equal(resolveMoodIllustration({ activeSession: session, detailRole: role, roleForm, useRoleForm: false }), "D:/yin/calm.png");
    });
    it("prefers current session mood over default mood", () => {
        assert.equal(resolveCurrentMood({
            activeSession: createSession({ current_mood: "开心" }),
            detailRole: createRole(),
            roleForm: createRoleForm(),
        }), "开心");
    });
    it("resolves the illustration bound to the current mood", () => {
        assert.equal(resolveMoodIllustration({
            activeSession: createSession({ current_mood: "开心" }),
            detailRole: createRole({
                illustrations: ["assets/roles/mira/happy.png"],
                illustrations_abs: ["D:\\roles\\mira\\happy.png"],
            }),
            roleForm: createRoleForm({
                moodIllustrationBindings: {
                    开心: "assets/roles/mira/happy.png",
                },
            }),
        }), "D:\\roles\\mira\\happy.png");
    });
    it("does not treat a raw filesystem path as a registered role resource", () => {
        assert.equal(resolveMoodIllustration({
            activeSession: createSession({ current_mood: "开心" }),
            detailRole: createRole(),
            roleForm: createRoleForm({
                moodIllustrationBindings: {
                    开心: "D:\\roles\\mira\\happy.png",
                },
            }),
        }), "");
    });
    it("returns an empty string when the current mood has no bound illustration", () => {
        assert.equal(resolveMoodIllustration({
            activeSession: createSession({ current_mood: "警觉" }),
            detailRole: createRole(),
            roleForm: createRoleForm({
                defaultMood: "平静",
                moodIllustrationBindings: {
                    平静: "D:\\roles\\mira\\calm.png",
                },
            }),
        }), "");
    });
});
