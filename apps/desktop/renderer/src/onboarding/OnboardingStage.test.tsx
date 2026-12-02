import React, { act } from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientApplicationProvider } from "../../../../client/src/application/ClientApplication";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { ClientNavigationProvider, useClientNavigation } from "../../../../client/src/navigation/ClientNavigation";
import { useRoleCreation } from "../../../../client/src/roles/useRoleCreation";
import { roleHarness, testHost, testRole, testResource } from "../../../../client/src/roles/roleTestHarness";
import { createSettingsDraft } from "../settings/testFixtures";
import { createModelRegistration } from "../settings/modelRegistration";
import { onboardingStorageKey, reconcileOnboarding } from "./onboardingState";
import { useOnboardingController } from "./useOnboardingController";
import { OnboardingStage } from "./OnboardingStage";

test("a real refreshed workspace step keeps the created role's cleanup recovery visible until handoff succeeds", async () => {
  const h = roleHarness();
  await h.services.sessions.identify();
  let cleanupFailed = true;
  let backendRoles: ReturnType<typeof testRole>[] = [];
  const host = testHost({
    selectFiles: async () => [{ id: "selection", name: "avatar.png", size: 1, mime_type: "image/png", previewUrl: null }],
    prepareFile: async () => ({ attachment_id: "avatar", resource: testResource(), purpose: "role_asset", expires_at: "later" }),
    discardAttachments: async () => { if (cleanupFailed) throw new Error("cleanup offline"); },
  });
  const view = await mountTestComponent(null);
  const settings = createSettingsDraft();
  settings.models.registrations = [createModelRegistration()];
  window.localStorage.setItem(onboardingStorageKey, JSON.stringify(reconcileOnboarding(null, false, false)));
  Object.defineProperty(window, "miraDesktop", { configurable: true, value: {
    applicationSessionId: async () => "test-process", onEvent: () => () => {},
    readSettings: async () => ({ configPath: "", generation: 1, formData: settings }),
    invoke: async ({ method }: { method: string }) => ({ id: "read", type: "response", method, error: null, payload: { roles: backendRoles } }),
  } });
  const lifecycle = { ready: true, refreshBridge: async () => true, restartBridge: async () => {} };
  let creation!: ReturnType<typeof useRoleCreation>, controller!: ReturnType<typeof useOnboardingController>;
  function Harness() {
    creation = useRoleCreation({ services: h.services, host, lifetime: "test" });
    controller = useOnboardingController(async () => true, lifecycle);
    const navigation = useClientNavigation({ lifetime: "test", editor: creation.navigationEditor });
    return <ClientApplicationProvider services={h.services}><ClientHostProvider host={host}><ClientNavigationProvider navigation={navigation}>
      <OnboardingStage roleCreation={creation} controller={controller} paused={false} />
    </ClientNavigationProvider></ClientHostProvider></ClientApplicationProvider>;
  }
  const button = (label: string) => Array.from(view.container.querySelectorAll("button")).find(item => item.textContent?.includes(label));
  async function reveal(label: string) {
    for (let index = 0; index < 6 && !button(label); index++) {
      const advance = view.container.querySelector<HTMLButtonElement>('[aria-label="继续对话"]');
      assert.ok(advance); await act(() => advance.click());
    }
    assert.ok(button(label), `expected visible ${label}`);
  }
  try {
    await view.render(<Harness />);
    await act(async () => { await controller.refresh(); });
    assert.equal(controller.progress?.step, "role");
    await reveal("创建角色");
    await act(async () => { await creation.pickAvatar(); });
    await act(() => creation.updateForm(form => ({ ...form, name: "first", systemPrompt: "rules", profile: { character: { behavior_rules: "rules" } } })));
    const target = creation.targetId;
    await act(() => button("创建角色")?.click());
    const request = await h.next("roles.create");
    backendRoles = [testRole(target)];
    await act(async () => { request.ok({ role: backendRoles[0] }); await new Promise<void>(resolve => setImmediate(resolve)); });
    assert.equal(controller.progress?.step, "workspace");
    assert.equal(creation.status, "created");
    assert.equal(creation.targetId, target);
    assert.match(view.container.querySelector('[aria-current="step"]')?.textContent ?? "", /角色/);
    assert.match(creation.error, /cleanup offline/);
    assert.match(view.container.textContent ?? "", /操作未完成，请重试/);
    assert.ok(button("详情"));
    assert.ok(button("继续"));
    assert.equal(button("进入 Shiori"), undefined);
    cleanupFailed = false;
    await act(async () => { button("继续")?.click(); await new Promise<void>(resolve => setImmediate(resolve)); });
    assert.equal(creation.status, "editing");
    assert.notEqual(creation.targetId, target);
    await reveal("进入 Shiori");
    assert.match(view.container.querySelector('[aria-current="step"]')?.textContent ?? "", /开始/);
    assert.equal(h.pending.filter(item => item.method === "roles.create").length, 0);
  } finally { await view.cleanup(); }
});
