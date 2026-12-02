import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { useRoleAssets } from "./useRoleAssets";
import { useRoleEditor } from "./useRoleEditor";
import { roleHarness, testHost, testRole } from "./roleTestHarness";

test("moving one asset sends only its binding and accepts independent remote moves; category removal keeps explicit deletions", async () => {
    const { services, next } = roleHarness();
    await services.sessions.identify();
    const categories = ["default", "a", "b"].map(id => ({ id, name: id, allow_role_send: false }));
    const initial = { ...testRole(), illustrations: ["first.png", "second.png"], asset_categories: categories,
        asset_category_bindings: { "first.png": "default", "second.png": "default" } };
    services.sessions.setRoles([initial]);
    const host = testHost();
    let editor!: ReturnType<typeof useRoleEditor>, assets!: ReturnType<typeof useRoleAssets>;
    function Harness() {
        editor = useRoleEditor({ services, lifetime: "owner", });
        assets = useRoleAssets({ services, host, editor });
        return null;
    }
    const view = await mountTestComponent(<Harness />);
    try {
        await act(() => editor.open(initial.id));
        let moving!: Promise<boolean>;
        await act(() => { moving = assets.organize(categories, { ...initial.asset_category_bindings, "second.png": "b" }); });
        const move = await next("roles.assets.update");
        assert.deepEqual(move.payload, { role_id: initial.id, asset_category_bindings: { "second.png": "b" } });
        // Another client committed first.png while this client still had the old map.
        const combined = { ...initial, asset_category_bindings: { "first.png": "a", "second.png": "b" } };
        await act(async () => { move.ok({ role: combined }); assert.equal(await moving, true); });
        assert.deepEqual(services.sessions.getSnapshot().roles[0].asset_category_bindings, combined.asset_category_bindings);
        assert.deepEqual(editor.role?.asset_category_bindings, combined.asset_category_bindings);
        let deleting!: Promise<boolean>;
        const remaining = categories.filter(category => category.id !== "b");
        await act(() => { deleting = assets.organize(remaining, { "first.png": "a" }, ["second.png"]); });
        const remove = await next("roles.assets.update");
        assert.deepEqual(remove.payload, { role_id: initial.id, asset_categories: remaining,
            asset_category_bindings: { "second.png": null }, removed_asset_keys: ["second.png"] });
        await act(async () => {
            remove.ok({ role: { ...combined, asset_categories: remaining, illustrations: ["first.png"], asset_category_bindings: { "first.png": "a" } } });
            assert.equal(await deleting, true);
        });
        assert.deepEqual(editor.role?.asset_category_bindings, { "first.png": "a" });
    } finally { await view.cleanup(); }
});
