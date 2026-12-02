import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { useRoleModelSelection } from "./useRoleModelSelection";
import { roleHarness, testRole } from "./roleTestHarness";
test("switching A to B to A rejects the first A completion and keeps registration effort defaults", async () => {
    const { services, next } = roleHarness();
    await services.sessions.identify();
    const a = { ...testRole("a"), runtime_config: { dialogue_model_registration_id: "model" } }, b = testRole("b");
    services.sessions.setRoles([a, b]);
    let current!: ReturnType<typeof useRoleModelSelection>;
    function Harness({ roleId }: {
        roleId: string;
    }) { current = useRoleModelSelection({ services, roleId, ready: true }); return null; }
    async function reads() { const models = await next("roles.modelOptions"), roles = await next("roles.list"); await act(async () => { models.ok({ registrations: [{ id: "model", model: "actual-model", effort: "high" }] }); roles.ok({ roles: [a, b] }); }); }
    const view = await mountTestComponent(<Harness roleId="a"/>);
    try {
        await reads();
        assert.equal(current.selection?.dialogueEffort, "high");
        assert.equal(current.selection?.visualEffort, "high");
        let first!: Promise<boolean>;
        await act(async () => { first = current.update("dialogueEffort", "low"); });
        const old = await next("roles.update");
        assert.equal(current.saving, true);
        await view.render(<Harness roleId="b"/>);
        await reads();
        assert.equal(current.saving, false);
        await view.render(<Harness roleId="a"/>);
        await reads();
        assert.equal(current.saving, false);
        let second!: Promise<boolean>;
        await act(async () => { second = current.update("dialogueEffort", "max"); });
        const fresh = await next("roles.update");
        await act(async () => { fresh.ok({ role: { ...a, runtime_config: { ...a.runtime_config, dialogue_model_effort: "max" } } }); assert.equal(await second, true); });
        await act(async () => { old.ok({ role: { ...a, runtime_config: { ...a.runtime_config, dialogue_model_effort: "low" } } }); assert.equal(await first, false); });
        assert.equal(current.selection?.dialogueEffort, "max");
        assert.equal(current.saving, false);
    }
    finally {
        await view.cleanup();
    }
});
