import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import { mountWithClientNavigation as mountTestComponent } from "../shared/testing/clientNavigation";
import { deviceFixture, mobileAccessTestHost, mobileButton } from "./mobileAccessTestFixtures";

async function loadSection() {
  const bootstrap = await mountTestComponent(null);
  const { MobileAccessSettingsSection } = await import("./MobileAccessSettingsSection");
  await bootstrap.cleanup();
  return MobileAccessSettingsSection;
}

async function edit(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("disabling access uses the saved address even with an invalid draft, and hides its invitation", async () => {
  const Section = await loadSection();
  const host = mobileAccessTestHost();
  const view = await mountTestComponent(<Section />, { windowGlobals: { miraDesktop: host.miraDesktop } });
  try {
    await act(async () => mobileButton(view.container, "生成配对二维码").click());
    assert.ok(view.container.querySelector('img[alt="手机配对二维码"]'));
    const address = view.container.querySelector<HTMLInputElement>('input[aria-label="外网地址"]');
    assert.ok(address);
    await edit(address, "broken address");
    await act(async () => view.container.querySelector<HTMLButtonElement>('[role="switch"]')?.click());
    assert.equal(host.state.status.enabled, false);
    assert.equal(host.state.status.public_origin, "https://shiori.example.com");
    assert.equal(view.container.querySelector('img[alt="手机配对二维码"]'), null);
    assert.equal(view.container.querySelector('[role="switch"]')?.getAttribute("aria-checked"), "false");
  } finally { await view.cleanup(); }
});

test("revocation failure keeps the device and dialog; retry revokes the selected device and refreshes the list", async () => {
  const Section = await loadSection();
  const host = mobileAccessTestHost();
  host.state.status.devices = [deviceFixture()];
  host.state.revokeError = "设备记录未能保存";
  const view = await mountTestComponent(<Section />, { windowGlobals: { miraDesktop: host.miraDesktop } });
  try {
    await act(async () => mobileButton(view.container, "撤销").click());
    assert.equal(host.state.status.devices.length, 1);
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    await act(async () => mobileButton(dialog, "撤销设备").click());
    assert.equal(host.state.status.devices.length, 1);
    assert.match(dialog.textContent ?? "", /设备记录未能保存/);
    host.state.revokeError = "";
    await act(async () => mobileButton(dialog, "撤销设备").click());
    assert.equal(host.state.status.devices.length, 0);
    assert.equal(view.container.querySelector("li"), null);
  } finally { await view.cleanup(); }
});

test("changing the origin requires confirming that paired devices will lose access", async () => {
  const Section = await loadSection();
  const host = mobileAccessTestHost();
  host.state.status.devices = [deviceFixture()];
  const view = await mountTestComponent(<Section />, { windowGlobals: { miraDesktop: host.miraDesktop } });
  try {
    const address = view.container.querySelector<HTMLInputElement>('input[aria-label="外网地址"]');
    assert.ok(address);
    await edit(address, "https://phone.example.com");
    await act(async () => view.container.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    assert.equal(host.state.status.public_origin, "https://shiori.example.com");
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    await act(async () => mobileButton(dialog, "更改地址").click());
    assert.equal(host.state.status.public_origin, "https://phone.example.com");
    assert.equal(host.state.status.devices.length, 0);
    await act(async () => mobileButton(view.container, "检查外网连接").click());
    assert.match(view.container.textContent ?? "", /外网入口不可达/);
    assert.equal(view.container.querySelector('img[alt="手机配对二维码"]'), null);
  } finally { await view.cleanup(); }
});
