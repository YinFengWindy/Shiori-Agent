import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { act } from "react";
import { DesktopUpdateController } from "../../../src/updateController.js";
import type { DesktopUpdateApi, DesktopUpdateState } from "../../../src/updateContract.js";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { useDesktopUpdates } from "./useDesktopUpdates";

test("a late initial snapshot cannot overwrite a newer update event and subscriptions are cleaned up", async () => {
  const view = await mountTestComponent(null);
  let completeSnapshot!: (state: DesktopUpdateState) => void;
  let notify!: (state: DesktopUpdateState) => void;
  let unsubscribed = false;
  const snapshot: DesktopUpdateState = { revision: 0, currentVersion: "0.2.0", phase: "idle", latestVersion: null, progress: 0, error: null };
  const api: DesktopUpdateApi = {
    getState: () => new Promise((resolve) => { completeSnapshot = resolve; }),
    check: async () => snapshot,
    install: async () => undefined,
    onState: (listener) => { notify = listener; return () => { unsubscribed = true; }; },
  };
  Object.defineProperty(window, "miraDesktop", { configurable: true, value: { updates: api } });
  function Harness() {
    const { state } = useDesktopUpdates();
    return <output>{state?.phase}</output>;
  }
  try {
    await view.render(<Harness />);
    await act(async () => notify({ ...snapshot, revision: 2, phase: "downloaded" }));
    await act(async () => completeSnapshot(snapshot));
    assert.equal(view.container.textContent, "downloaded");
  } finally {
    await view.cleanup();
  }
  assert.equal(unsubscribed, true);
});

test("a local install keeps its confirmed version when a newer download arrives", async () => {
  const view = await mountTestComponent(null);
  const listeners = new Set<(state: DesktopUpdateState) => void>();
  const engine = Object.assign(new EventEmitter(), {
    autoDownload: false,
    checkForUpdates: async () => null,
    downloadUpdate: async () => [],
    quitAndInstall: () => undefined,
  });
  const controller = new DesktopUpdateController({
    version: "0.2.0", engine,
    publish: (state) => { for (const listener of listeners) listener(state); },
    onError: () => undefined,
  });
  const api: DesktopUpdateApi = {
    getState: async () => controller.getState(),
    check: () => controller.check(),
    install: async (version) => controller.install(version),
    onState: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  Object.defineProperty(window, "miraDesktop", { configurable: true, value: { updates: api } });
  engine.emit("update-downloaded", { version: "0.3.0" });
  const confirmedVersion = "0.3.0";
  function Harness() {
    const { state, error, install } = useDesktopUpdates();
    return <><output>{state?.phase}:{error}</output><button onClick={() => void install(confirmedVersion)}>安装已确认版本</button></>;
  }
  try {
    await view.render(<Harness />);
    await act(async () => engine.emit("update-downloaded", { version: "0.4.0" }));
    await act(async () => view.container.querySelector<HTMLButtonElement>("button")!.click());
    assert.equal(controller.getState().phase, "downloaded");
    assert.match(view.container.querySelector("output")!.textContent, /更新版本已改变/);
  } finally {
    await view.cleanup();
    controller.dispose();
  }
});
