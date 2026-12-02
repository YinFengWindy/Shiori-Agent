import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoleEditorStore } from "./roleEditorStore";
import { deferred, roleHarness, testRole } from "./roleTestHarness";
import type { RolePluginAdapter } from "./rolePluginAdapter";
test("remote disjoint profile/mood updates and later typing survive an in-flight save", async () => {
    const { services, next } = roleHarness();
    const initial = testRole();
    initial.runtime_config = { mood_illustration_bindings: { calm: "asset-a" } };
    services.sessions.setRoles([initial]);
    const owner = createRoleEditorStore(services);
    const off = services.sessions.subscribe(owner.observe);
    owner.open(initial.id);
    owner.update(form => ({ ...form, name: "local name", profile: { ...form.profile, character: { ...form.profile?.character, personality: "local personality" } }, moodIllustrationBindings: { ...form.moodIllustrationBindings, calm: "asset-b" } }));
    const remote = { ...initial, description: "remote description", profile: { ...initial.profile, character: { ...initial.profile.character, response_constraints: "remote constraint" } }, runtime_config: { mood_illustration_bindings: { calm: "asset-a", happy: "asset-c" } } };
    services.sessions.setRoles([remote]);
    assert.equal(owner.getSnapshot().draft.name, "local name");
    assert.equal(owner.getSnapshot().draft.description, "remote description");
    assert.equal(owner.getSnapshot().draft.profile?.character?.response_constraints, "remote constraint");
    assert.deepEqual(owner.getSnapshot().draft.moodIllustrationBindings, { calm: "asset-b", happy: "asset-c" });
    const work = owner.save(), call = await next("roles.update");
    assert.deepEqual(call.payload.fields, { name: "local name", profile: { character: { personality: "local personality" } } });
    assert.deepEqual(call.payload.runtime_patch, { mood_illustration_bindings: { calm: "asset-b" } });
    owner.update(form => ({ ...form, name: "later typing" }));
    call.ok({ role: { ...remote, name: "local name", profile: { ...remote.profile, character: { ...remote.profile.character, personality: "local personality" } }, runtime_config: { mood_illustration_bindings: { calm: "asset-b", happy: "asset-c" } } } });
    assert.equal(await work, true);
    assert.equal(owner.getSnapshot().draft.name, "later typing");
    assert.equal(owner.getSnapshot().draft.description, "remote description");
    assert.equal(owner.dirty(), true);
    const identity = owner.getSnapshot().lifetime;
    owner.reset();
    assert.equal(owner.getSnapshot().lifetime, identity);
    assert.equal(owner.dirty(), false);
    off();
});

function delayedPlugin(services: ReturnType<typeof roleHarness>["services"]) {
    const started = deferred<Parameters<RolePluginAdapter["afterSave"]>[0]>();
    const finished = deferred<void>();
    let first = true;
    const adapter: RolePluginAdapter = {
        read: () => ({}), dirty: () => false, merge: () => ({}),
        commit: async (update, baseline) => Object.keys(update).length === 1
            ? baseline : (await services.request("roles.update", update)).role,
        async afterSave(args) {
            if (!first) return;
            first = false;
            started.resolve(args);
            await finished.promise;
        },
    };
    return { adapter, started: started.promise, finish: () => finished.resolve() };
}

test("a plugin acknowledgment preserves newer host state without inventing edits in the next save", async () => {
    const { services, next } = roleHarness();
    const initial = testRole();
    services.sessions.setRoles([initial]);
    const rpc = delayedPlugin(services), owner = createRoleEditorStore(services, rpc.adapter);
    const off = services.sessions.subscribe(owner.observe);
    owner.open(initial.id);
    try {
        const saving = owner.save(), receipt = await rpc.started;
        const remote = { ...initial, name: "phone name", runtime_config: { dialogue_model_registration_id: "phone-model" }, plugin_state: { other: { enabled: true } } };
        services.sessions.setRoles([remote]);
        receipt.accept("rpc", { enabled: true });
        rpc.finish();
        assert.equal(await saving, true);
        const saved = services.sessions.getSnapshot().roles[0];
        assert.equal(saved.name, "phone name");
        assert.equal(saved.runtime_config.dialogue_model_registration_id, "phone-model");
        assert.deepEqual(saved.plugin_state, { other: { enabled: true }, rpc: { enabled: true } });
        assert.equal(owner.dirty(), false);
        services.sessions.setRoles([{ ...saved, name: "phone next" }]);
        owner.update(form => ({ ...form, description: "local description" }));
        const following = owner.save(), call = await next("roles.update");
        assert.deepEqual(call.payload, { role_id: initial.id, fields: { description: "local description" } });
        call.ok({ role: { ...saved, name: "phone next", description: "local description" } });
        assert.equal(await following, true);
        assert.equal(owner.getSnapshot().draft.name, "phone next");
        assert.equal(owner.dirty(), false);
    } finally { off(); }
});

test("a plugin acknowledgment cannot consume a later host edit or resurrect a removed role", async () => {
    const { services } = roleHarness(), initial = testRole();
    services.sessions.setRoles([initial]);
    const rpc = delayedPlugin(services), owner = createRoleEditorStore(services, rpc.adapter);
    const off = services.sessions.subscribe(owner.observe);
    owner.open(initial.id);
    try {
        const saving = owner.save(), receipt = await rpc.started;
        services.sessions.setRoles([{ ...initial, name: "phone name" }]);
        // This equals the original submission but was typed after core commit.
        owner.update(form => ({ ...form, name: initial.name }));
        receipt.accept("rpc", { enabled: true });
        assert.equal(owner.getSnapshot().draft.name, initial.name);
        assert.equal(owner.getSnapshot().role?.name, "phone name");
        assert.equal(owner.dirty(), true);
        services.sessions.removeRole(initial.id);
        receipt.accept("rpc", { enabled: false });
        rpc.finish();
        assert.equal(await saving, false);
        assert.deepEqual(services.sessions.getSnapshot().roles, []);
        assert.equal(owner.getSnapshot().role, null);
    } finally { off(); }
});
