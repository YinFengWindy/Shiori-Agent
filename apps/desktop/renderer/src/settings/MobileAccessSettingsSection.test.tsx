import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { changeInputValue, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientApiError } from "../../../../client/src/api/clientApi";
import type { ClientRemoteStatus } from "../../../../client/src/api/responses.generated";
import { ClientApplicationProvider } from "../../../../client/src/application/ClientApplication";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { ClientNavigationProvider, useClientNavigation } from "../../../../client/src/navigation/ClientNavigation";
import { createRemoteAccessController } from "../../../../client/src/access/remoteAccessController";
import { roleHarness, testHost } from "../../../../client/src/roles/roleTestHarness";
import { DesktopAccessProvider } from "./DesktopAccessContext";

const status = (): ClientRemoteStatus => ({ epoch: "epoch", revision: "revision-1", instance_id: "instance", enabled: true,
  public_origin: "https://shiori.example.com", port: 18765, local_url: "http://127.0.0.1:18765", listener_state: "listening", error: null,
  current_device_id: null, devices: [{ id: "phone", name: "Android", platform: "android", created_at: "", last_seen_at: "", expires_at: "", online: true }] });
function button(root: ParentNode, text: string) { const value = Array.from(root.querySelectorAll("button")).find(item => item.textContent?.trim() === text); assert.ok(value, `button ${text}`); return value; }
async function setup() {
  const view = await mountTestComponent(null);
  const { SettingsPageLayout } = await import("./SettingsPageLayout");
  const { MobileAccessSettingsSection } = await import("./MobileAccessSettingsSection");
  const harness = roleHarness(), owner = createRemoteAccessController(harness.services);
  harness.services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  let current = status();
  function Root() {
    const navigation = useClientNavigation({ lifetime: "desktop-access", editorSources: [owner.editorSource] });
    return <ClientApplicationProvider services={harness.services}><ClientHostProvider host={testHost()}><ClientNavigationProvider navigation={navigation}>
      <DesktopAccessProvider owner={owner}><SettingsPageLayout><MobileAccessSettingsSection /></SettingsPageLayout></DesktopAccessProvider>
    </ClientNavigationProvider></ClientHostProvider></ClientApplicationProvider>;
  }
  owner.connect(true);
  await view.render(<Root />);
  async function readback(next = current) {
    current = next;
    await act(async () => {
      while (harness.pending.some(call => call.method === "remote.status")) (await harness.next("remote.status")).ok(current);
    });
  }
  await readback();
  return { ...harness, owner, view, readback, async cleanup() { await view.cleanup(); owner.dispose(); } };
}

test("native shared access disables only the saved listener despite invalid draft fields and clears its invitation", async () => {
  const h = await setup();
  try {
    await act(async () => button(h.view.container, "生成配对二维码").click());
    await act(async () => (await h.next("remote.pairing.create")).ok({ pairing_id: "ticket", pairing_url: "https://shiori.example.com/#synthetic",
      qr_data_url: "data:image/png;base64,synthetic", expires_at: new Date(Date.now() + 300000).toISOString() }));
    assert.ok(h.view.container.querySelector("img"));
    await act(async () => button(h.view.container, "连接配置").click());
    await changeInputValue(h.view.container.querySelector<HTMLInputElement>('[aria-label="外网地址"]')!, "invalid-origin");
    await changeInputValue(h.view.container.querySelector<HTMLInputElement>('[aria-label="后端接入端口"]')!, "18.");
    await act(async () => h.view.container.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
    const dialog = document.querySelector('[role="dialog"]'); assert.ok(dialog);
    await act(async () => button(dialog, "确认更改").click());
    const write = await h.next("remote.configure");
    assert.deepEqual(write.payload.patch, { enabled: false });
    await act(async () => write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", revision: "revision-2", applied: true, listener_state: "disabled" }));
    assert.equal(h.view.container.querySelector('[data-testid="settings-saved-indicator"]')?.textContent, "正在保存…");
    await h.readback({ ...status(), enabled: false, revision: "revision-2", listener_state: "disabled" });
    assert.equal(h.view.container.querySelector('[data-testid="settings-saved-indicator"]')?.getAttribute("aria-hidden"), "false");
    assert.equal(h.owner.getSnapshot().pairing, null);
    assert.equal(h.owner.getSnapshot().status?.public_origin, "https://shiori.example.com");
  } finally { await h.cleanup(); }
});

test("native shared access retains a rejected revoke confirmation and retries the exact selected device", async () => {
  const h = await setup();
  try {
    await act(async () => button(h.view.container, "设备详情").click());
    await act(async () => button(h.view.container, "撤销").click());
    let dialog = document.querySelector('[role="dialog"]'); assert.ok(dialog);
    await act(async () => button(dialog!, "撤销设备").click());
    const first = await h.next("remote.devices.revoke");
    await act(async () => first.reject(new ClientApiError("设备记录未能保存", "rejected", "rejected")));
    assert.equal(h.view.container.querySelector('[data-testid="settings-saved-indicator"]')?.getAttribute("aria-hidden"), "true");
    dialog = document.querySelector('[role="dialog"]'); assert.ok(dialog);
    assert.match(dialog.textContent ?? "", /设备记录未能保存/);
    assert.equal(h.owner.getSnapshot().status?.devices.length, 1);
    await act(async () => button(dialog!, "撤销设备").click());
    const retry = await h.next("remote.devices.revoke");
    assert.equal(retry.payload.device_id, "phone");
    await act(async () => retry.ok({ operation_id: retry.payload.operation_id, epoch: "epoch", revision: "revision-2", applied: true, listener_state: "listening", device_id: "phone" }));
    await h.readback({ ...status(), revision: "revision-2", devices: [] });
    assert.equal(h.owner.getSnapshot().status?.devices.length, 0);
  } finally { await h.cleanup(); }
});

test("native shared access confirms an origin change before issuing the common configured patch", async () => {
  const h = await setup();
  try {
    await act(async () => button(h.view.container, "连接配置").click());
    await changeInputValue(h.view.container.querySelector<HTMLInputElement>('[aria-label="外网地址"]')!, "https://phone.example.com");
    await act(async () => h.view.container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    assert.equal(h.pending.some(call => call.method === "remote.configure"), false);
    const dialog = document.querySelector('[role="dialog"]'); assert.ok(dialog);
    await act(async () => button(dialog, "确认更改").click());
    const write = await h.next("remote.configure");
    assert.deepEqual(write.payload.patch, { public_origin: "https://phone.example.com" });
    await act(async () => write.ok({ operation_id: write.payload.operation_id, epoch: "epoch", revision: "revision-2", applied: true, listener_state: "listening" }));
    await h.readback({ ...status(), revision: "revision-2", public_origin: "https://phone.example.com", devices: [] });
    assert.equal(h.owner.getSnapshot().status?.public_origin, "https://phone.example.com");
  } finally { await h.cleanup(); }
});
