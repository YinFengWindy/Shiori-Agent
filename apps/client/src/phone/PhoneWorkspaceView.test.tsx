import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientHostProvider } from "../platform/ClientHost";
import { ClientApplicationProvider } from "../application/ClientApplication";
import { roleHarness, testHost } from "../roles/roleTestHarness";
import { createPhoneWorkspace } from "./phoneWorkspace";
import { conversation } from "./phoneTestFixtures";
import type { ClientNavigation } from "../navigation/ClientNavigation";

const bootstrap = await mountTestComponent(null);
const { PhoneWorkspace } = await import("./PhoneWorkspaceView");
const { ClientNavigationProvider, useClientNavigation } = await import("../navigation/ClientNavigation");
await bootstrap.cleanup();

test("mounted phone Back retains hidden conversation drafts, then guards the whole exit after view unmount", async () => {
  const { services, next } = roleHarness(), owner = createPhoneWorkspace(services);
  owner.connect(true); owner.openRole("joye");
  (await next("accounts.list")).ok({ accounts: [] });
  (await next("phone.conversations.list")).ok({ conversations: [conversation()] });
  await new Promise<void>(resolve => setImmediate(resolve));
  const threadId = conversation().thread_id, note = owner.openDraft("note", threadId);
  (await next("phone.conversation.note")).ok({ thread_id: threadId, note: "stored" });
  await new Promise<void>(resolve => setImmediate(resolve));
  owner.edit(note, "note", "unsaved");
  owner.navigate({ kind: "chat", accountId: "account", threadId });
  let navigation!: ClientNavigation;
  function Harness({ visible }: { visible: boolean }) {
    navigation = useClientNavigation({ lifetime: "auth", editorSources: [owner.editorSource] });
    return <ClientHostProvider host={testHost()}><ClientApplicationProvider services={services}>
      <ClientNavigationProvider navigation={navigation}>
        {visible ? <PhoneWorkspace owner={owner} retainedEditors={() => []} onClose={() => {}} /> : null}
      </ClientNavigationProvider>
    </ClientApplicationProvider></ClientHostProvider>;
  }
  const view = await mountTestComponent(<Harness visible />);
  try {
    await view.render(<Harness visible={false} />);
    assert.equal(owner.getSnapshot().drafts[0].fields.note, "unsaved");
    assert.equal(navigation.hasUnsavedChanges, true);
    await view.render(<Harness visible />);
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    assert.equal(owner.getSnapshot().view.kind, "chat");
    assert.deepEqual(navigation.confirmation?.labels, ["会话备注"]);
    await act(async () => { navigation.cancelLeave(); });
    assert.equal(owner.getSnapshot().drafts[0].fields.note, "unsaved");
    const back = document.querySelector<HTMLButtonElement>('button[aria-label="返回"]');
    assert.ok(back);
    await act(async () => { back.click(); });
    await act(async () => { assert.equal(await navigation.confirmLeave(), true); });
    assert.equal(owner.getSnapshot().view.kind, "account");
    assert.equal(owner.getSnapshot().drafts.length, 0);
    assert.equal(document.activeElement?.tagName, "H2");
  } finally { await view.cleanup(); owner.dispose(); }
});
