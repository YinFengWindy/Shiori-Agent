/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientHostProvider } from "../platform/ClientHost";
import { createEmptyRoleForm } from "./roleFormState";
import { testHost } from "./roleTestHarness";
import { RoleDetailPage } from "./RoleDetailPage";

test("tab selection and keyed content remain unchanged until the whole navigation is approved", async () => {
  let commit: (() => void) | undefined;
  const view = await mountTestComponent(<ClientHostProvider host={testHost()}><RoleDetailPage
    slots={{ accounts: <div data-accounts="">account workspace</div> }}
    activeRole={null} activeRoleId="" bridgeReady={false} previewAvatar={null} currentMood="" moodIllustrationUrl=""
    roleForm={createEmptyRoleForm()} roleFormDirty={false} savingRole={false}
    onBackToList={() => {}} onGoToChat={() => {}} onOpenAssetsPage={() => {}} onRoleModelChanged={() => {}}
    onUpdateRoleForm={() => {}} onResetRoleForm={() => {}} onSaveRole={() => {}}
    onRequestTabChange={async (next, apply) => { assert.equal(next, "accounts"); commit = apply; return false; }}
  /></ClientHostProvider>);
  try {
    const button = [...document.querySelectorAll<HTMLButtonElement>("nav button")].find(item => item.textContent === "账号");
    assert.ok(button);
    await act(async () => button.click());
    assert.equal(document.querySelector("[data-accounts]"), null);
    assert.equal(button.getAttribute("aria-current"), null);
    assert.ok(commit);
    await act(async () => commit!());
    assert.ok(document.querySelector("[data-accounts]"));
    assert.equal(button.getAttribute("aria-current"), "page");
  } finally { await view.cleanup(); }
});
