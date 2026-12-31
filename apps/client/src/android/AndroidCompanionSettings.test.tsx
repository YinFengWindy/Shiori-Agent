import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import React, { act } from "react";
import { mockableWindowTimers, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { AndroidCompanionSettings } from "./AndroidCompanionSettings";

async function mountSettings(t: TestContext) {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const requests: { id: string; method: string; payload: unknown }[] = [];
  const port: NonNullable<Window["ShioriAndroid"]> = {
    onmessage: null,
    postMessage(text) { requests.push(JSON.parse(text)); },
  };
  const view = await mountTestComponent(<AndroidCompanionSettings />, { windowGlobals: {
    ShioriAndroid: port, ...mockableWindowTimers, matchMedia: () => ({ matches: true }),
  } });
  function take(method: string, payload: object = {}) {
    const request = requests.shift();
    assert.ok(request, `missing ${method}`);
    assert.equal(request.method, method);
    assert.deepEqual(request.payload, payload);
    return async (result: object) => act(async () => {
      port.onmessage?.({ data: JSON.stringify({ id: request.id, result }) });
    });
  }
  const tick = (ms: number) => act(async () => t.mock.timers.tick(ms));
  const toggle = () => view.container.querySelector<HTMLButtonElement>('[role="switch"]')!;
  const link = () => view.container.querySelector<HTMLButtonElement>('button:not([role="switch"])');
  const visibility = (hidden: boolean) => act(async () => {
    Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await take("info")({ capabilities: { companion: true } });
  return { view, take, tick, toggle, link, visibility, requests };
}

test("a delayed permission denial wins over stale polling and returning from notifications never opts in", async t => {
  const { view, take, tick, toggle, link, visibility, requests } = await mountSettings(t);
  try {
    await take("companionStatus")({ enabled: false, state: "off" });
    await tick(10_000);
    const stale = take("companionStatus");
    await act(async () => toggle().click());
    const decide = take("setCompanion", { enabled: true });
    await visibility(true);
    await tick(120_000);
    await visibility(false);
    assert.equal(toggle().disabled, true);
    assert.equal(toggle().getAttribute("aria-checked"), "false");
    assert.deepEqual(requests, []);
    await decide({ enabled: false, state: "permission" });
    await stale({ enabled: true, state: "connected" });
    assert.equal(toggle().getAttribute("aria-checked"), "false");
    await act(async () => link()!.click());
    await take("openCompanionSettings", { section: "notifications" })({});
    await visibility(true);
    await visibility(false);
    await take("companionStatus")({ enabled: false, state: "off" });
    assert.equal(link(), null);
    assert.equal(toggle().getAttribute("aria-checked"), "false");
    assert.deepEqual(requests, []);
  } finally { await view.cleanup(); }
});

test("only foreground settings poll, resume supersedes old reads, and stopping removes battery guidance", async t => {
  const { view, take, tick, toggle, link, visibility, requests } = await mountSettings(t);
  try {
    await take("companionStatus")({ enabled: false, state: "off" });
    await act(async () => toggle().click());
    await take("setCompanion", { enabled: true })({ enabled: true, state: "connecting" });
    assert.equal(toggle().getAttribute("aria-checked"), "true");
    await tick(10_000);
    const stale = take("companionStatus");
    await tick(30_000);
    await act(async () => link()!.click());
    await take("openCompanionSettings", { section: "battery" })({});
    await visibility(true);
    await tick(60_000);
    assert.deepEqual(requests, []);
    await visibility(false);
    await take("companionStatus")({ enabled: true, state: "connected" });
    await stale({ enabled: false, state: "off" });
    assert.match(view.container.querySelector('[role="status"]')!.textContent ?? "", /已连接到电脑/);
    await act(async () => toggle().click());
    await take("setCompanion", { enabled: false })({ enabled: false, state: "off" });
    assert.equal(link(), null);
    assert.equal(toggle().getAttribute("aria-checked"), "false");
    await view.render(<div />);
    await tick(30_000);
    assert.deepEqual(requests, []);
  } finally { await view.cleanup(); }
});
