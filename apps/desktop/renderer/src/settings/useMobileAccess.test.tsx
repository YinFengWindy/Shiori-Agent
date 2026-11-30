import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import { mockableWindowTimers, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { RemotePairing } from "../../../src/remoteAccessContract";
import { deviceFixture, mobileAccessTestHost, pairingFixture } from "./mobileAccessTestFixtures";
import { useMobileAccess } from "./useMobileAccess";

function Probe() {
  const access = useMobileAccess();
  return <><button onClick={() => void access.createPairing()}>配对</button><output>{access.pairing?.pairing_url ?? "none"}</output></>;
}

test("a consumed invitation is removed after polling; expiry and unmount stop further polling", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: Date.parse("2026-11-30T08:00:00Z") });
  const host = mobileAccessTestHost();
  const view = await mountTestComponent(<Probe />, { windowGlobals: { ...mockableWindowTimers, miraDesktop: host.miraDesktop } });
  const tick = (ms: number) => act(async () => t.mock.timers.tick(ms));
  const shown = () => view.container.querySelector("output")?.textContent;
  try {
    const initialReads = host.state.reads;
    await tick(6000);
    assert.equal(host.state.reads, initialReads, "closed pairing does not poll");
    await act(async () => view.container.querySelector("button")?.click());
    assert.match(shown() ?? "", /#secret$/);
    host.state.status = { ...host.state.status, devices: [deviceFixture()] };
    await tick(3000);
    assert.equal(shown(), "none");
    const consumedReads = host.state.reads;
    await tick(6000);
    assert.equal(host.state.reads, consumedReads);
    await act(async () => view.container.querySelector("button")?.click());
    await tick(10_000);
    assert.equal(shown(), "none", "expired invitations disappear");
    const expiredReads = host.state.reads;
    await tick(6000);
    assert.equal(host.state.reads, expiredReads);
    await act(async () => view.container.querySelector("button")?.click());
    await view.render(null);
    const unmountedReads = host.state.reads;
    await tick(6000);
    assert.equal(host.state.reads, unmountedReads);
    assert.equal(host.listeners.size, 0);
  } finally { await view.cleanup(); }
});

test("a late pairing reply cannot redisplay an invitation after the backend disconnects", async () => {
  const host = mobileAccessTestHost();
  let resolvePairing!: (pairing: RemotePairing) => void;
  host.state.pair = new Promise<RemotePairing>((resolve) => { resolvePairing = resolve; });
  const view = await mountTestComponent(<Probe />, { windowGlobals: { miraDesktop: host.miraDesktop } });
  try {
    await act(async () => view.container.querySelector("button")?.click());
    await act(async () => host.emit("bridge.exit"));
    await act(async () => resolvePairing(pairingFixture()));
    assert.equal(view.container.querySelector("output")?.textContent, "none");
  } finally { await view.cleanup(); }
});
