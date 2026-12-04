import React, { act, useState } from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientApplicationProvider } from "../../../../client/src/application/ClientApplication";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { ClientNavigationProvider, useClientNavigation } from "../../../../client/src/navigation/ClientNavigation";
import { useRoleCreation } from "../../../../client/src/roles/useRoleCreation";
import { RoleCreatePage } from "../../../../client/src/roles/RoleCreatePage";
import { deferred, roleHarness, testHost, testRole } from "../../../../client/src/roles/roleTestHarness";
import { OnboardingRoleStep } from "./OnboardingRoleStep";

async function mountCreation(onSaved: (roleId: string) => Promise<boolean>) {
  const h = roleHarness(), host = testHost();
  await h.services.sessions.identify();
  let creation!: ReturnType<typeof useRoleCreation>;
  let setRegular!: (regular: boolean) => void, setLifetime!: (lifetime: string) => void;
  function Harness() {
    const [regular, updateRegular] = useState(false), [lifetime, updateLifetime] = useState("initial");
    setRegular = updateRegular; setLifetime = updateLifetime;
    creation = useRoleCreation({ services: h.services, host, lifetime });
    const navigation = useClientNavigation({ lifetime, editorSources: [creation.editorSource] });
    return <ClientApplicationProvider services={h.services}><ClientHostProvider host={host}><ClientNavigationProvider navigation={navigation}>
      {regular ? <RoleCreatePage bridgeReady creating={creation.creating || creation.preparing || creation.status !== "editing"}
        form={creation.form} roleCardImport={creation.imported} onPickAvatar={() => {}} onClearAvatar={() => {}} onBackToList={() => {}}
        onCreateRole={() => void creation.submit()} onResetForm={() => void creation.reset()} onUpdateForm={creation.updateForm}
        onPreviewRoleCard={() => {}} onCancelRoleCardImport={() => {}} />
        : <OnboardingRoleStep creation={creation} onSaved={onSaved} onBusyChange={() => {}} onReact={() => {}} />}
    </ClientNavigationProvider></ClientHostProvider></ClientApplicationProvider>;
  }
  const view = await mountTestComponent(<Harness />);
  return { ...view, h, creation: () => creation,
    fill: (name: string) => act(() => creation.updateForm(form => ({ ...form, name, systemPrompt: "rules", profile: { character: { behavior_rules: "rules" } } }))),
    async click(label: string) {
      const button = Array.from(view.container.querySelectorAll("button")).find(item => item.textContent?.includes(label));
      assert.ok(button); assert.equal(button.disabled, false);
      await act(() => button.click());
    },
    showRegular: () => act(() => setRegular(true)),
    changeLifetime: () => act(() => { h.services.resources.clear(); setLifetime("new scope"); }),
  };
}

test("a confirmed onboarding handoff retires the created target so the normal new-role page is editable", async () => {
  const view = await mountCreation(async () => true);
  try {
    await view.fill("first role");
    const target = view.creation().targetId;
    await view.click("创建角色");
    const request = await view.h.next("roles.create");
    assert.equal(request.payload.role_id, target);
    await act(() => request.ok({ role: testRole(target) }));
    assert.equal(view.creation().status, "editing");
    assert.notEqual(view.creation().targetId, target);
    assert.equal(view.h.services.sessions.getSnapshot().roles[0].id, target);
    await view.showRegular();
    const input = view.container.querySelector<HTMLInputElement>('[data-testid="new-role-name"]');
    assert.ok(input); assert.equal(input.value, ""); assert.equal(input.closest("fieldset")?.disabled, false);
    await view.fill("next role");
    const submit = view.container.querySelector<HTMLButtonElement>('[data-testid="create-role-button"]');
    assert.ok(submit); assert.equal(submit.disabled, false);
  } finally { await view.cleanup(); }
});

test("a failed onboarding refresh retains the created identity and Continue never submits a duplicate role", async () => {
  let refreshed = false;
  const view = await mountCreation(async () => refreshed);
  try {
    await view.fill("first role");
    const target = view.creation().targetId;
    await view.click("创建角色");
    const request = await view.h.next("roles.create");
    await act(() => request.ok({ role: testRole(target) }));
    assert.equal(view.creation().status, "created");
    assert.equal(view.creation().createdRole?.id, target);
    assert.match(view.container.textContent ?? "", /角色已创建，刷新失败/);
    refreshed = true;
    await view.click("继续");
    assert.equal(view.creation().status, "editing");
    assert.equal(view.h.pending.filter(item => item.method === "roles.create").length, 0);
    assert.equal(view.h.services.sessions.getSnapshot().roles.length, 1);
  } finally { await view.cleanup(); }
});

test("an old onboarding handoff cannot clear a new authorization's creation draft", async () => {
  const refresh = deferred<boolean>();
  const view = await mountCreation(() => refresh.promise);
  try {
    await view.fill("first role");
    await view.click("创建角色");
    const request = await view.h.next("roles.create");
    await act(() => request.ok({ role: testRole(String(request.payload.role_id)) }));
    assert.equal(view.creation().status, "created");
    await view.changeLifetime();
    await view.fill("new draft");
    const newTarget = view.creation().targetId;
    window.localStorage.setItem("miraDesktop.activeRoleId", "new scope selection");
    await act(async () => { refresh.resolve(true); await refresh.promise; });
    assert.equal(view.creation().targetId, newTarget);
    assert.equal(view.creation().form.name, "new draft");
    assert.equal(view.creation().status, "editing");
    assert.equal(window.localStorage.getItem("miraDesktop.activeRoleId"), "new scope selection");
  } finally { await view.cleanup(); }
});
