import React, { act } from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientApplicationProvider } from "../../../../client/src/application/ClientApplication";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { ClientNavigationProvider, useClientNavigation } from "../../../../client/src/navigation/ClientNavigation";
import { useRoleCreation } from "../../../../client/src/roles/useRoleCreation";
import { roleHarness, testHost, testRole, testResource } from "../../../../client/src/roles/roleTestHarness";
import { testSettings } from "../../../../client/src/settings/settingsTestHarness";
import { useSettingsPageController } from "../../../../client/src/settings/useSettingsPageController";
import { SettingsControllerProvider } from "../../../../client/src/settings/SettingsContext";
import { onboardingKeys, reconcileOnboarding } from "./onboardingState";
import { useOnboardingController, type OnboardingHost } from "../../../../client/src/onboarding/useOnboardingController";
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
  const settings = testSettings();
  settings.models = [{ id: "local", provider: "openai", base_url: "https://example.test", model: "test",
    effort: "none", model_context_window: 1000, model_auto_compact_token_limit: null,
    credential: { kind: "empty", configured: false, available: false } }];
  const onboardingHost: OnboardingHost = { scope: "instance:owner", sessionId: "test-process", storage: window.localStorage,
    sessionStorage: window.sessionStorage, enterWorkspace: async () => true, reconnect: async () => {} };
  window.localStorage.setItem(onboardingKeys(onboardingHost.scope).progress, JSON.stringify(reconcileOnboarding(null, false, false)));
  let creation!: ReturnType<typeof useRoleCreation>, controller!: ReturnType<typeof useOnboardingController>;
  function Harness() {
    creation = useRoleCreation({ services: h.services, host, lifetime: "test" });
    const settingsController = useSettingsPageController({ services: h.services, lifetime: "test", ready: true, activate: false });
    controller = useOnboardingController({ services: h.services, settings: settingsController.owner, host: onboardingHost, ready: true, lifetime: "test" });
    const navigation = useClientNavigation({ lifetime: "test", editorSources: [creation.editorSource] });
    return <ClientApplicationProvider services={h.services}><ClientHostProvider host={host}><SettingsControllerProvider controller={settingsController}><ClientNavigationProvider navigation={navigation}>
      <OnboardingStage roleCreation={creation} controller={controller} paused={false} />
    </ClientNavigationProvider></SettingsControllerProvider></ClientHostProvider></ClientApplicationProvider>;
  }
  async function replyRefresh() {
    const read = await h.next("settings.read"), roles = await h.next("roles.list");
    await act(async () => { read.ok(settings); roles.ok({ roles: backendRoles }); await new Promise<void>(resolve => setImmediate(resolve)); });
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
    await replyRefresh();
    assert.equal(controller.progress?.step, "role");
    await reveal("创建角色");
    await act(async () => { await creation.pickAvatar(); });
    await act(() => creation.updateForm(form => ({ ...form, name: "first", systemPrompt: "rules", profile: { character: { behavior_rules: "rules" } } })));
    const target = creation.targetId;
    await act(() => button("创建角色")?.click());
    const request = await h.next("roles.create");
    backendRoles = [testRole(target)];
    await act(async () => { request.ok({ role: backendRoles[0] }); await new Promise<void>(resolve => setImmediate(resolve)); });
    await replyRefresh();
    assert.equal(controller.progress?.step, "workspace");
    assert.equal(creation.status, "created");
    assert.equal(creation.targetId, target);
    assert.match(view.container.querySelector('[aria-current="step"]')?.textContent ?? "", /角色/);
    assert.match(creation.error, /cleanup offline/);
    assert.match(view.container.textContent ?? "", /cleanup offline/);
    assert.ok(button("继续"));
    assert.equal(button("进入 Shiori"), undefined);
    cleanupFailed = false;
    await act(async () => { button("继续")?.click(); await new Promise<void>(resolve => setImmediate(resolve)); });
    await replyRefresh();
    assert.equal(creation.status, "editing");
    assert.notEqual(creation.targetId, target);
    await reveal("进入 Shiori");
    assert.match(view.container.querySelector('[aria-current="step"]')?.textContent ?? "", /开始/);
    assert.equal(h.pending.filter(item => item.method === "roles.create").length, 0);
  } finally { await view.cleanup(); }
});
