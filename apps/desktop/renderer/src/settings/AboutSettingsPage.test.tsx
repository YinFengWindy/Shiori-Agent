import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import type { DesktopUpdateApi, DesktopUpdateState } from "../../../src/updateContract.js";
import { createInstanceController } from "../../../../client/src/instance/instanceController";
import { roleHarness, testHost } from "../../../../client/src/roles/roleTestHarness";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { HostActionConfirmation } from "../../../../client/src/instance/HostActionConfirmation";
import { mountWithClientNavigation as mountTestComponent } from "../shared/testing/clientNavigation";
import { appearancePrefsStorageKey } from "../shared/appearancePrefs";
import { resetAppearancePrefsCache } from "../shared/useAppearancePrefs";
import { DesktopInstanceProvider } from "./DesktopInstanceContext";
import { AboutSettingsPage } from "./AboutSettingsPage";

function button(text: string) {
  const found = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(item => item.textContent?.trim() === text);
  assert.ok(found, `missing button ${text}`); return found;
}
async function fixture(connected = true, mascot = true) {
  resetAppearancePrefsCache();
  const harness = roleHarness();
  harness.services.sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  const instance = createInstanceController(harness.services);
  const opened: string[] = [], installs: string[] = [];
  let checks = 0, notify!: (state: DesktopUpdateState) => void;
  const localState: DesktopUpdateState = { revision: 0, currentVersion: "0.2.0", phase: "idle", latestVersion: null, progress: 0, error: null };
  const updates: DesktopUpdateApi = { getState: async () => localState, onState: listener => { notify = listener; return () => undefined; },
    check: async () => { checks++; return { ...localState, revision: 1, phase: "current" }; }, install: async version => { installs.push(version); } };
  const host = testHost({ openExternal: async url => { opened.push(url); } });
  const status = { available: true, host_ref: "host", host_epoch: "main", update: { host_epoch: "main", revision: 1,
    current_version: "0.2.0", latest_version: "0.3.0", phase: "downloaded", progress: 100, error_code: null, error_phase: null } };
  if (connected) {
    instance.connect(true);
    (await harness.next("instance.info")).ok({ instance_id: "instance", epoch: "epoch", generation: 1, client_api_version: 7,
      backend: { version: "backend-version", build_id: null }, connection: { authority: "local_owner", device_id: null },
      host: { host_ref: "host", host_epoch: "main", platform: "win32", version: "0.2.0", available: true,
        capabilities: ["backend.restart", "application.relaunch", "update.check", "update.install"] } });
    (await harness.next("instance.host.status")).ok(status);
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  const view = await mountTestComponent(null, { windowGlobals: { miraDesktop: { updates } } });
  if (!mascot) window.localStorage.setItem(appearancePrefsStorageKey, JSON.stringify({ version: 1, backdropMotion: true, mascot: false }));
  const render = () => view.render(<ClientHostProvider host={host}><DesktopInstanceProvider owner={instance}>
    <AboutSettingsPage /><HostActionConfirmation owner={instance.actions} />
  </DesktopInstanceProvider></ClientHostProvider>);
  return { ...harness, instance, view, render, status, updates, opened, installs, checks: () => checks, notify: (state: DesktopUpdateState) => notify(state), localState,
    cleanup: async () => { await view.cleanup(); instance.dispose(); resetAppearancePrefsCache(); } };
}

test("connected native About uses the common exact-version confirmation and the root's single dialog", async () => {
  const f = await fixture();
  try {
    await f.render();
    assert.ok(f.view.container.querySelector('[data-testid="about-mascot"] [aria-label="Windows 应用更新"]'));
    assert.equal(f.view.container.querySelector('[aria-label="版本"], [aria-label="Windows Shiori"], [aria-label="诊断报告"]'), null);
    assert.equal(f.view.container.querySelector('[aria-label="本机更新救援"]'), null);
    await act(async () => button("重启并安装").click());
    const preparation = await f.next("instance.host.prepare");
    assert.equal(preparation.payload.expected_version, "0.3.0");
    await act(async () => preparation.ok({ confirmation_ref: "approval", activity_revision: "activity", activity: { revision: "activity", items: [] }, graceful_stop_ms: 5000, forced_stop_ms: 2000 }));
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 1);
    assert.equal(button("重启并安装更新").disabled, true);
    await act(async () => document.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')!.click());
    await act(async () => button("重启并安装更新").click());
    const install = await f.next("instance.host.update.install");
    assert.equal(install.payload.expected_version, "0.3.0");
    assert.equal(install.payload.confirmation_ref, "approval");
    assert.equal(install.payload.approval, "current_and_handoff");
    await act(async () => install.ok({ operation_id: install.payload.operation_id, outcome: "handed_off" }));
    assert.equal(f.checks(), 0); assert.deepEqual(f.installs, [], "connected actions never bypass the shared host owner");
    for (const link of Array.from(f.view.container.querySelectorAll<HTMLAnchorElement>("a"))) await act(async () => link.click());
    assert.deepEqual(f.opened, ["https://github.com/YinFengWindy/Shiori-Agent/releases/latest", "https://github.com/YinFengWindy/Shiori-Agent", "mailto:3174898512@qq.com"]);
  } finally { await f.cleanup(); }
});

test("the update card recovers failed and unavailable host reads before starting a single update action", async () => {
  const f = await fixture();
  try {
    // A failed status read leaves the previously downloaded version in the controller.
    const failed = f.instance.refreshHost();
    (await f.next("instance.host.status")).reject(new Error("status timed out"));
    await failed;
    await f.render();
    const primary = () => f.view.container.querySelector<HTMLButtonElement>('[aria-label="Windows 应用更新"] button')!;
    assert.equal(primary().textContent, "重试读取更新状态");
    await act(() => primary().click());
    const unavailable = await f.next("instance.host.status");
    assert.equal(primary().disabled, true);
    await act(() => unavailable.ok({ ...f.status, available: false, update: null }));
    assert.equal(primary().disabled, false);

    await act(() => primary().click());
    const recovered = await f.next("instance.host.status");
    await act(() => primary().click());
    const current = { ...f.status, update: { ...f.status.update, revision: 2, phase: "current", latest_version: null } };
    await act(() => recovered.ok(current));
    assert.equal(primary().textContent, "检查更新");
    assert.deepEqual(f.pending.map(call => call.method), []);

    await act(() => primary().click());
    const check = await f.next("instance.host.update.check");
    await act(() => primary().click());
    await act(() => check.ok(current));
    assert.deepEqual(f.pending.map(call => call.method), []);
  } finally { await f.cleanup(); }
});

test("offline About retains actual local update progress and confirms the displayed install version", async () => {
  const f = await fixture(false);
  try {
    await f.render();
    const rescue = f.view.container.querySelector('[aria-label="本机更新救援"]'); assert.ok(rescue);
    await act(async () => rescue.querySelector<HTMLButtonElement>("button")!.click());
    assert.equal(f.checks(), 1);
    await act(async () => f.notify({ ...f.localState, revision: 2, phase: "downloading", latestVersion: "0.3.0", progress: 45 }));
    assert.equal(rescue.querySelector("progress")?.value, 45);
    assert.equal(rescue.querySelector<HTMLButtonElement>("button")?.disabled, true);
    await act(async () => f.notify({ ...f.localState, revision: 3, phase: "error", errorPhase: "installing", error: "更新安装失败", latestVersion: "0.3.0" }));
    await act(async () => button("重试安装").click());
    assert.deepEqual(f.installs, ["0.3.0"]);
    assert.equal(f.pending.length, 0, "local rescue does not depend on backend RPC");
  } finally { await f.cleanup(); }
});

test("offline QQ contact copies and opens a dismissible QR dialog from the group number", async () => {
  const f = await fixture(false, false), written: string[] = [];
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { written.push(text); } } });
  try {
    await f.render();
    assert.equal(f.view.container.querySelector('[data-testid="about-mascot"]'), null);
    const trigger = button("1129810364");
    await act(async () => trigger.click());
    assert.deepEqual(written, ["1129810364"]);
    const dialog = document.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.ok(dialog.querySelector('img[alt="Shiori-Agent交流群二维码，群号 1129810364"]'));
    assert.equal(dialog.querySelector('[role="status"]')?.textContent, "群号已复制");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    assert.equal(document.querySelector('[role="dialog"]'), null);
  } finally { await f.cleanup(); }
});
