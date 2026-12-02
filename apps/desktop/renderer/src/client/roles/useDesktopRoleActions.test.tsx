import React, { act } from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { useRoleCreation } from "../../../../../client/src/roles/useRoleCreation";
import { useRoleEditor } from "../../../../../client/src/roles/useRoleEditor";
import { roleHarness, testHost, testRole, testResource } from "../../../../../client/src/roles/roleTestHarness";
import { getFeedbackSnapshot, resetFeedback } from "../../shared/feedback/feedbackStore";
import { FeedbackToaster } from "../../shared/feedback/FeedbackToaster";
import { useDesktopRoleActions } from "./useDesktopRoleActions";

test("navigation and cleanup failures preserve the created target with an actionable retry and no duplicate creation", async () => {
  let cleanupFailed = true;
  const h = roleHarness(), host = testHost({
    selectFiles: async () => [{ id: "selection", name: "avatar.png", size: 1, mime_type: "image/png", previewUrl: null }],
    prepareFile: async () => ({ attachment_id: "prepared-avatar", resource: testResource(), purpose: "role_asset", expires_at: "later" }),
    discardAttachments: async () => { if (cleanupFailed) throw new Error("cleanup offline"); },
  });
  await h.services.sessions.identify();
  let creation!: ReturnType<typeof useRoleCreation>, actions!: ReturnType<typeof useDesktopRoleActions>;
  let failing = true, openedId = "";
  function Harness() {
    creation = useRoleCreation({ services: h.services, host, lifetime: "test" });
    const editor = useRoleEditor({ services: h.services, lifetime: "test" });
    actions = useDesktopRoleActions({ services: h.services, creation, editor, lifetime: "test", afterDelete() {},
      openCreated: async role => { if (failing) throw new Error("navigation failed"); openedId = role.id; } });
    return <FeedbackToaster />;
  }
  const view = await mountTestComponent(<Harness />);
  await act(() => resetFeedback());
  try {
    await act(async () => { await creation.pickAvatar(); });
    await act(() => creation.updateForm(form => ({ ...form, name: "first", systemPrompt: "rules", profile: { character: { behavior_rules: "rules" } } })));
    const target = creation.targetId;
    let creating!: Promise<void>;
    await act(() => { creating = actions.createRole(); });
    const request = await h.next("roles.create");
    await act(async () => { request.ok({ role: testRole(target) }); await creating; });
    assert.equal(creation.status, "created");
    assert.equal(creation.createdRole?.id, target);
    assert.match(getFeedbackSnapshot().at(-1)?.message ?? "", /角色已创建，打开失败：navigation failed/);
    failing = false;
    await act(async () => { await actions.createRole(); });
    assert.equal(openedId, target);
    assert.equal(creation.status, "created");
    const feedback = getFeedbackSnapshot().at(-1);
    assert.match(feedback?.message ?? "", /角色已创建，临时资源清理未完成/);
    assert.ok(feedback?.action);
    cleanupFailed = false;
    const retry = Array.from(view.container.querySelectorAll("button")).find(button => button.textContent === "重试");
    assert.ok(retry);
    await act(async () => { retry.click(); await new Promise<void>(resolve => setImmediate(resolve)); });
    assert.equal(creation.status, "editing");
    assert.notEqual(creation.targetId, target);
    assert.equal(h.pending.filter(item => item.method === "roles.create").length, 0);
    assert.equal(h.services.sessions.getSnapshot().roles.length, 1);
  } finally { await act(() => resetFeedback()); await view.cleanup(); }
});
