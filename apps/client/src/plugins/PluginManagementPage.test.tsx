import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act, useState } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { createInstanceController } from "../instance/instanceController";
import { ClientNavigationProvider, useClientNavigation } from "../navigation/ClientNavigation";
import { testHost, testResource } from "../roles/roleTestHarness";
import { pluginEntry, pluginHarness } from "./pluginTestHarness";
import { createPluginPackageController } from "./pluginPackageController";
import { PluginManagementPage } from "./PluginManagementPage";
import { PluginPackageDialogs } from "./PluginPackageDialogs";

test("same-ID details and nested package closure preserve the exact target and unknown operation", async () => {
  const first = pluginEntry("candidate-a"), second = pluginEntry("candidate-b");
  const { services, catalog, next } = await pluginHarness([first, second]), discarded: string[] = [];
  const host = testHost({
    filePolicy: async purpose => ({ purpose, extensions: [".zip"], mime_types: ["application/zip"], max_file_bytes: 1000, max_count: 1, max_image_pixels: 0 }),
    selectFiles: async () => [{ id: "selection", name: "plugin.zip", mime_type: "application/zip", size: 10, previewUrl: null }],
    prepareFile: async () => ({ attachment_id: "upload", purpose: "plugin_package", expires_at: new Date(Date.now() + 60000).toISOString(), resource: { ...testResource("upload"), kind: "file" } }),
    discardAttachments: async ids => { discarded.push(...ids); },
  });
  const packages = createPluginPackageController(services, host, catalog), instance = createInstanceController(services);
  let selected: string | null = second.entry_ref;
  function Harness() {
    const [entry, setEntry] = useState<string | null>(second.entry_ref);
    const navigation = useClientNavigation({ lifetime: "auth", editorSources: [packages.editorSource] });
    return <ClientNavigationProvider navigation={navigation}>
      <PluginManagementPage catalog={catalog} packages={packages} instance={instance} selectedEntryRef={entry}
        onSelectEntry={next => { selected = next; setEntry(next); }} onOpenConfig={() => {}} onRequestTrust={() => {}} />
      <PluginPackageDialogs owner={packages} />
    </ClientNavigationProvider>;
  }
  const view = await mountTestComponent(<Harness />);
  try {
    const uninstall = document.querySelector<HTMLButtonElement>('[data-plugin-action="uninstall"]');
    assert.ok(uninstall);
    await act(async () => { uninstall.click(); });
    assert.equal(packages.getSnapshot().uninstall?.entry.candidate_ref, "candidate-b");
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    assert.equal(packages.getSnapshot().uninstall, null);
    assert.equal(selected, "candidate-b");
    assert.ok(document.querySelector('[data-plugin-action="uninstall"]'));
    await act(async () => { void packages.pickPackage(); });
    const prepare = await next("plugins.packages.preview");
    await act(async () => { prepare.ok({ preview: { preview_id: "preview", attachment_id: "upload", name: "Plugin", plugin_id: "plugin", version: "2", previous_version: "", action: "install",
      expires_at: new Date(Date.now() + 60000).toISOString(), expanded_bytes: 10, target_candidate_ref: null, trust_ref: "package-trust" } }); });
    await act(async () => { void packages.confirm(); });
    const write = await next("plugins.packages.confirm");
    await act(async () => { write.reject(new Error("reply lost")); });
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    assert.ok(packages.getSnapshot().draft, "Escape must not silently retire an unknown preparation");
    assert.deepEqual(discarded, []);
    const dialogs = [...document.querySelectorAll('[role="dialog"]')], confirmation = dialogs.at(-1);
    assert.match(confirmation?.textContent ?? "", /不代表后端操作已取消/);
    const closeLocal = [...confirmation!.querySelectorAll("button")].find(button => button.textContent === "关闭本地准备");
    assert.ok(closeLocal); await act(async () => { closeLocal.click(); });
    assert.equal(packages.getSnapshot().draft, null);
    assert.deepEqual(discarded, ["upload"]);
    assert.equal(packages.getSnapshot().operations.find(operation => operation.id === write.payload.operation_id)?.unknown, true);
    assert.match(document.body.textContent ?? "", /原安装结果仍未知/);
    assert.equal(selected, "candidate-b");
  } finally { await view.cleanup(); packages.dispose(); instance.dispose(); catalog.dispose(); }
});
