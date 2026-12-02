import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { desktopResources } from "../client/desktopClientHost";
import { DesktopPluginChatImageActions } from "./DesktopPluginChatImageActions";
import { pluginChatImageActionsRegistry } from "./pluginFeatureRegistry";
import { resetPluginEnabledStateForTests, setPluginEnabledSnapshot } from "./pluginEnabledStateStore";

test("replacing a stable resource version hides the old SDK path until native resolution completes", async () => {
  const resource = { id: "stable", version: "1", name: "scene.png", kind: "image" as const, mime_type: "image/png",
    availability: "available" as const, source_id: null, size_bytes: 10, url: "shiori-asset://resource/stable" };
  desktopResources.clear(); desktopResources.register(resource);
  pluginChatImageActionsRegistry.register({ pluginId: "sample", Component: ({ target }) => <span>{target.path}</span> });
  setPluginEnabledSnapshot([{ id: "sample", enabled: true, state: "ACTIVE" }]);
  let resolveNext!: (path: string) => void;
  let pending: Promise<string> = Promise.resolve("old-source.png");
  const view = await mountTestComponent(<DesktopPluginChatImageActions
    target={{ resourceId: "stable", sessionKey: "role:r", historyKey: "m:0", messageId: "m", mediaIndex: 0, timestamp: null }}
    onError={error => assert.fail(error)} onNotice={() => {}} onSessionUpdate={() => {}} />, {
    windowGlobals: { miraDesktop: { clientFiles: { pluginImage: () => pending }, onEvent: () => () => {} } },
  });
  try {
    await act(async () => { await Promise.resolve(); });
    assert.match(view.container.textContent ?? "", /old-source/);
    pending = new Promise(resolve => { resolveNext = resolve; });
    await act(async () => { desktopResources.register({ ...resource, version: "2" }); });
    assert.doesNotMatch(view.container.textContent ?? "", /old-source/);
    await act(async () => { resolveNext("new-source.png"); await pending; });
    assert.match(view.container.textContent ?? "", /new-source/);
  } finally {
    await view.cleanup(); desktopResources.clear();
    pluginChatImageActionsRegistry.unregister("sample"); resetPluginEnabledStateForTests();
  }
});
