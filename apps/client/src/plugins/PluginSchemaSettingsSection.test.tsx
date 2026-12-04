import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { pluginEntry, pluginHarness } from "./pluginTestHarness";
import { createPluginConfigController } from "./pluginConfigController";

const bootstrap = await mountTestComponent(null);
const { PluginSchemaSettingsSection } = await import("./PluginSchemaSettingsSection");
await bootstrap.cleanup();

test("safe generic form retains invalid JSON after unmount and exposes protected array entries separately", async () => {
  const { services, catalog, next } = await pluginHarness(), owner = createPluginConfigController(services, catalog);
  const opening = owner.prepareCandidate(pluginEntry());
  (await next("plugin.config.read")).ok({ epoch: "epoch", generation: 1, candidate_ref: "candidate-a", plugin_id: "plugin",
    schema_revision: "schema", config_revision: "config", status: "editable", reason: "",
    schema: { type: "object", properties: { names: { type: "array", items: { type: "string" } } } },
    values: { names: ["ordinary", null] }, protected_fields: [{ path: ["names", 1], kind: "reference", configured: true, available: null, opaque: false }],
    atomic_fields: [{ path: ["names"], field_revision: "array", contains_protected: true }] });
  const target = await opening; assert.ok(target); owner.openTarget(target);
  const view = await mountTestComponent(<PluginSchemaSettingsSection owner={owner} target={target} />);
  try {
    assert.ok(document.querySelector('textarea[aria-label="names"]'));
    assert.match(document.body.textContent ?? "", /可用性未知/);
    await act(async () => { owner.updateText(owner.editorFor(target)!.identity, ["names"], "[", "json"); });
    await view.render(null);
    assert.equal(owner.editorSource.getSnapshot()[0].dirty, true);
    await view.render(<PluginSchemaSettingsSection owner={owner} target={target} />);
    assert.equal(document.querySelector<HTMLTextAreaElement>('textarea[aria-label="names"]')?.value, "[");
    const save = [...document.querySelectorAll("button")].find(button => button.textContent === "保存");
    assert.equal(save?.disabled, true);
    assert.match(document.body.textContent ?? "", /JSON 格式无效/);
  } finally { await view.cleanup(); owner.dispose(); catalog.dispose(); }
});
