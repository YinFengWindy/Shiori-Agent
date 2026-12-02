import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRoleCreationRequest } from "./roleCreation";
test("manual profile-only creation uses its structured content, not an obsolete prompt", () => {
    const form = { name: " Joye ", description: "", systemPrompt: "obsolete", profile: { character: { personality: " careful ", nickname: "J" } } };
    const request = buildRoleCreationRequest(form, "role-target");
    assert.equal(request.method, "roles.create");
    assert.ok("system_prompt" in request.payload);
    assert.equal(request.payload.system_prompt, "careful");
    assert.equal(request.payload.name, "Joye");
    assert.throws(() => buildRoleCreationRequest({ ...form, profile: { character: {} } }, "role-target"), /不能为空/);
});
test("import avatar omission preserves the card default while explicit clearing sends null", () => {
    const form = { name: "Joye", description: "", systemPrompt: "", importId: "preview", profile: { character: {} } };
    const keep = buildRoleCreationRequest(form, "role-target"), clear = buildRoleCreationRequest({ ...form, avatarSource: "" }, "role-target");
    assert.ok("overrides" in keep.payload && "overrides" in clear.payload);
    assert.equal("avatar_attachment_id" in keep.payload.overrides!, false);
    assert.equal(clear.payload.overrides?.avatar_attachment_id, null);
    assert.equal("system_prompt" in keep.payload.overrides!, false);
});
