import React, { act } from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { deferred, testRole } from "../../../../../client/src/roles/roleTestHarness";
import { useDesktopOnboardingHost } from "./useDesktopOnboardingHost";

test("only a successful workspace handoff in the same authorization persists the selected Windows role", async () => {
  const view = await mountTestComponent(null);
  Object.defineProperty(window, "miraDesktop", { configurable: true, value: { applicationSessionId: async () => "process-id" } });
  const oldRead = deferred<boolean>();
  let refresh = () => oldRead.promise, opened = false;
  let host!: ReturnType<typeof useDesktopOnboardingHost>;
  const bridge = { ready: true, refreshBridge: () => refresh(), restartBridge: async () => {} };
  function Harness({ lifetime }: { lifetime: string }) {
    host = useDesktopOnboardingHost({ scope: "instance:local", lifetime, bridge, openRole: async () => opened });
    return null;
  }
  try {
    await view.render(<Harness lifetime="first" />);
    assert.equal(host.sessionId, "process-id");
    window.localStorage.setItem("miraDesktop.activeRoleId", "existing");
    const late = host.enterWorkspace(testRole("old"));
    await view.render(<Harness lifetime="second" />);
    await act(() => oldRead.resolve(true));
    assert.equal(await late, false);
    assert.equal(window.localStorage.getItem("miraDesktop.activeRoleId"), "existing");
    refresh = async () => true;
    assert.equal(await host.enterWorkspace(testRole("current")), false);
    assert.equal(window.localStorage.getItem("miraDesktop.activeRoleId"), "existing");
    opened = true;
    assert.equal(await host.enterWorkspace(testRole("current")), true);
    assert.equal(window.localStorage.getItem("miraDesktop.activeRoleId"), "current");
  } finally { await view.cleanup(); }
});
