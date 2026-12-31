import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { runtime, storageEpoch } from "../../../android/ota.json";
import { CLIENT_API_VERSION } from "../api/requests.generated";
import { AndroidBootBoundary } from "./AndroidBootBoundary";
import type { AndroidUpdateSnapshot } from "./otaTypes";

function bootHarness(installedRuntime = runtime) {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  let health: "trial" | "healthy" | "failed" = "trial";
  const ota: AndroidUpdateSnapshot = {
    enabled: true, channel: "preview", runtime: installedRuntime, clientApi: CLIENT_API_VERSION, storageEpoch,
    current: { id: "candidate", sourceRevision: "a".repeat(40), sequence: 1, embedded: false },
    staged: null, phase: "idle", error: null, bootToken: "document-one", trial: true,
  };
  const port = {
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage(text: string) {
      const request = JSON.parse(text);
      if (request.method === "info") {
        queueMicrotask(() => port.onmessage?.({ data: JSON.stringify({ id: request.id, result: { version: "0.1.2", platform: "android", protocol: 1, ota } }) }));
        return;
      }
      assert.equal(request.payload.bootToken, "document-one");
      if (request.method === "bundleReady") {
        // Blessing code before its real child committed would break recovery.
        assert.ok(document.querySelector('[data-local-shell="offline"]'));
        health = "healthy";
      } else if (request.method === "bundleFailed") health = "failed";
      else assert.fail(`Unexpected method: ${request.method}`);
      queueMicrotask(() => port.onmessage?.({ data: JSON.stringify({ id: request.id, result: { accepted: true } }) }));
    },
  };
  return {
    windowGlobals: {
      ShioriAndroid: port,
      requestAnimationFrame: (callback: FrameRequestCallback) => { const id = ++nextFrame; frames.set(id, callback); return id; },
      cancelAnimationFrame: (id: number) => frames.delete(id),
    },
    get health() { return health; },
    get pendingFrames() { return frames.size; },
    async frame() {
      const pending = [...frames.entries()];
      await act(async () => { for (const [id, callback] of pending) { frames.delete(id); callback(0); } });
    },
  };
}

test("a committed offline shell is confirmed only after painting, without a backend-ready signal", async () => {
  const native = bootHarness();
  const view = await mountTestComponent(<AndroidBootBoundary><div data-local-shell="offline">电脑未连接</div></AndroidBootBoundary>, native);
  try {
    assert.equal(view.container.textContent, "电脑未连接");
    assert.equal(native.health, "trial");
    await native.frame();
    assert.equal(native.health, "trial");
    await native.frame();
    assert.equal(native.health, "healthy");
  } finally { await view.cleanup(); }
});

test("a root render failure reports recovery and cannot confirm the broken bundle", async context => {
  context.mock.method(console, "error", () => undefined);
  const native = bootHarness();
  function BrokenShell(): React.ReactNode { throw new Error("broken initial UI"); }
  const view = await mountTestComponent(<AndroidBootBoundary><BrokenShell /></AndroidBootBoundary>, native);
  try {
    assert.match(view.container.querySelector('[role="alert"]')?.textContent ?? "", /界面启动失败/);
    await native.frame(); await native.frame();
    assert.equal(native.health, "failed");
    assert.equal(native.pendingFrames, 0);
  } finally { await view.cleanup(); }
});

test("disposing the document before its second frame cannot bless a later document", async () => {
  const native = bootHarness();
  const view = await mountTestComponent(<AndroidBootBoundary><div data-local-shell="offline">电脑未连接</div></AndroidBootBoundary>, native);
  try {
    await native.frame();
    await view.render(<div>已离开原页面</div>);
    await native.frame();
    assert.equal(native.health, "trial");
    assert.equal(native.pendingFrames, 0);
  } finally { await view.cleanup(); }
});

test("the previous native runtime cannot confirm a new notification bridge bundle", async context => {
  context.mock.method(console, "error", () => undefined);
  const native = bootHarness(runtime - 1);
  const view = await mountTestComponent(<AndroidBootBoundary><div data-local-shell="offline" /></AndroidBootBoundary>, native);
  try {
    await native.frame(); await native.frame();
    assert.equal(native.health, "failed");
    assert.ok(view.container.querySelector('[role="alert"]'));
  } finally { await view.cleanup(); }
});
