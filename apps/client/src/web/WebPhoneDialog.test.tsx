import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientApplicationProvider } from "../application/ClientApplication";
import { ClientNavigationProvider, useClientNavigation, type ClientNavigation } from "../navigation/ClientNavigation";
import { createPhoneWorkspace } from "../phone/phoneWorkspace";
import { roleHarness } from "../roles/roleTestHarness";
import { MobileChatPhonePage } from "./WebPhoneDialog";

test("routed phone gives system Back to the dirty inner editor and releases it at home", async () => {
  const { services, next } = roleHarness();
  const owner = createPhoneWorkspace(services);
  owner.connect(true);
  owner.openRole("joye");
  (await next("accounts.list")).ok({ accounts: [] });
  (await next("phone.conversations.list")).ok({ conversations: [] });
  let navigation!: ClientNavigation;
  let rootBacks = 0;
  function Harness() {
    navigation = useClientNavigation({ lifetime: "auth", editorSources: [owner.editorSource] });
    return <ClientApplicationProvider services={services}><ClientNavigationProvider navigation={navigation}>
      <MobileChatPhonePage owner={owner} retainedEditors={() => []} onBack={() => { rootBacks++; }} />
    </ClientNavigationProvider></ClientApplicationProvider>;
  }
  const view = await mountTestComponent(<Harness />);
  try {
    assert.equal(await navigation.requestBack(null), "root");
    const settings = document.querySelector<HTMLButtonElement>('button[aria-label="旁听设置"]');
    assert.ok(settings);
    await act(async () => { settings.click(); });
    await act(async () => { (await next("phone.listening.defaults")).ok({ default_daily_cap: 12 }); });
    const draft = owner.getSnapshot().drafts[0];
    await act(async () => { owner.edit(draft.identity, "cap", "24"); });
    await act(async () => { assert.equal(await navigation.requestBack(null), "handled"); });
    assert.deepEqual(navigation.confirmation?.labels, ["默认旁听上限"]);
    await act(async () => { navigation.cancelLeave(); });
    assert.equal(owner.getSnapshot().drafts[0].fields.cap, "24");
    await act(async () => { await navigation.requestBack(null); });
    await act(async () => { await navigation.confirmLeave(); });
    assert.equal(owner.getSnapshot().view.kind, "home");
    assert.equal(document.activeElement, document.querySelector("h1"));
    assert.equal(rootBacks, 0);
    assert.equal(await navigation.requestBack(null), "root");
    const [back] = document.querySelectorAll<HTMLButtonElement>('button[aria-label="返回"]');
    assert.ok(back);
    await act(async () => { back.click(); });
    assert.equal(rootBacks, 1);
    assert.deepEqual(owner.getSnapshot().accounts, []); // The route commit closes the owner.
  } finally { await view.cleanup(); owner.dispose(); }
});
