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

test("an open role model menu follows admitted settings changes and reconnects without restoring a stale catalog", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { services, next } = roleHarness();
    await services.sessions.identify();
    services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
    const role = { ...testRole(), runtime_config: { dialogue_model_registration_id: "model" } };
    services.sessions.setRoles([role]);
    let current!: ReturnType<typeof useRoleModelSelection>;
    function Harness() {
        current = useRoleModelSelection({ services, roleId: role.id, ready: true });
        return null;
    }
    const view = await mountTestComponent(<Harness />);
    try {
        const initial = await next("roles.modelOptions"), roles = await next("roles.list");
        await act(async () => {
            initial.ok({ registrations: [{ id: "model", model: "old-model", effort: "low" }] });
            roles.ok({ roles: [role] });
        });
        assert.equal(current.selection?.dialogueEffort, "low");
        await act(async () => {
            services.sessions.receive({ method: "runtime.applied", connection_id: "connection", epoch: "epoch", watermark: 1,
                payload: { epoch: "epoch", generation: 2, changed: true } });
        });
        const changed = await next("roles.modelOptions");
        await act(async () => { changed.ok({ registrations: [{ id: "model", model: "new-model", effort: "high" }] }); });
        assert.equal(current.registrations[0].model, "new-model");
        assert.equal(current.selection?.dialogueEffort, "high");
        await act(async () => {
            services.sessions.receive({ method: "runtime.applied", connection_id: "connection", epoch: "epoch", watermark: 3,
                payload: { epoch: "epoch", generation: 3, changed: true } });
        });
        const stale = await next("roles.modelOptions");
        await act(async () => { services.sessions.disconnect(); });
        await act(async () => { stale.ok({ registrations: [{ id: "model", model: "stale-model", effort: "none" }] }); });
        assert.equal(current.registrations.length, 0);
        await act(async () => { services.sessions.resetConnection({ connectionId: "next-connection", epoch: "epoch" }); });
        const reconnected = await next("roles.modelOptions");
        await act(async () => { reconnected.ok({ registrations: [{ id: "model", model: "current-model", effort: "max" }] }); });
        assert.equal(current.registrations[0].model, "current-model");
        assert.equal(current.selection?.dialogueEffort, "max");
        assert.equal(current.error, "");
    } finally {
        await view.cleanup();
        services.sessions.disconnect();
    }
});
