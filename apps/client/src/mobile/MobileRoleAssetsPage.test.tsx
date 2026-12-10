import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { ClientRole } from "../api/responses.generated";
import { ClientNavigationProvider, useClientNavigation, type ClientNavigation } from "../navigation/ClientNavigation";
import { ClientHostProvider } from "../platform/ClientHost";
import { createRoleFormFromRole } from "../roles/roleFormState";
import { completeTestRole, testHost } from "../roles/roleTestHarness";
import { MobileRoleAssetsPage } from "./MobileRoleAssetsPage";

test("removing a previewed asset while its category list is open leaves only the sheet to dismiss", async () => {
  const host = testHost();
  const role = completeTestRole({ illustrations: ["portrait.png"] });
  let navigation!: ClientNavigation;
  function Harness({ role }: { role: ClientRole }) {
    navigation = useClientNavigation({ lifetime: "role-assets", editorSources: [] });
    return <ClientHostProvider host={host}><ClientNavigationProvider navigation={navigation}>
      <MobileRoleAssetsPage activeRole={role} bridgeReady savingSelection={false} roleForm={createRoleFormFromRole(role)}
        selectedAvatarAsset="" selectedChatBackground="" onBackToDetail={() => {}} onPickAssets={() => {}}
        onRemoveAsset={() => {}} onUpdateAssetOrganization={async () => true} onSaveSelections={() => {}} />
    </ClientNavigationProvider></ClientHostProvider>;
  }
  const view = await mountTestComponent(<Harness role={role} />);
  try {
    view.window.happyDOM.settings.device.prefersReducedMotion = "reduce";
    const asset = view.container.querySelector<HTMLButtonElement>('button[aria-label="查看素材"]');
    assert.ok(asset);
    await act(async () => asset.click());
    const sheet = view.container.querySelector("dialog[open]");
    const field = sheet?.querySelector<HTMLButtonElement>('[role="combobox"]');
    assert.ok(sheet && field);
    await act(async () => field.click());
    assert.equal(field.getAttribute("aria-expanded"), "true");
    await act(async () => { await navigation.requestBack(null); });
    assert.equal(field.getAttribute("aria-expanded"), "false");
    assert.ok(sheet.hasAttribute("open"));

    await act(async () => field.click());
    const list = sheet.querySelector('[role="listbox"]');
    assert.ok(list && document.activeElement && list.contains(document.activeElement));
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    assert.equal(document.activeElement, field);
    assert.equal(field.getAttribute("aria-expanded"), "false");
    assert.ok(sheet.hasAttribute("open"));

    await act(async () => field.click());
    assert.equal(field.getAttribute("aria-expanded"), "true");
    await view.render(<Harness role={completeTestRole({ id: role.id, illustrations: [] })} />);
    assert.equal(field.isConnected, false);
    assert.ok(sheet.hasAttribute("open"));
    await act(async () => { await navigation.requestBack(null); });
    assert.equal(sheet.hasAttribute("open"), false, "one Back after remote deletion must close the preview");
    assert.equal(await navigation.requestBack(null), "root");
  } finally { await view.cleanup(); }
});
