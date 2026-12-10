import assert from "node:assert/strict";
import { test } from "node:test";
import { autosaveDebounceMs } from "@yinfengwindy/shiori-sdk/host-internal";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { pluginEntry, pluginHarness } from "./pluginTestHarness";
import { createPluginConfigController } from "./pluginConfigController";

const bootstrap = await mountTestComponent(null);
const { PluginSchemaSettingsSection } = await import("./PluginSchemaSettingsSection");
await bootstrap.cleanup();

test("safe generic form retains invalid JSON after unmount and exposes protected array entries separately", async () => {
  const { services, catalog, next, pending } = await pluginHarness(), owner = createPluginConfigController(services, catalog);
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
    await act(() => new Promise<void>(resolve => setTimeout(resolve, autosaveDebounceMs + 30)));
    assert.equal(pending.some(call => call.method === "plugin.config.patch"), false);
    assert.match(document.body.textContent ?? "", /JSON 格式无效/);
  } finally { await view.cleanup(); owner.dispose(); catalog.dispose(); }
});

test("reset removes the stored override and reads its default; a secret replacement waits for confirmation", async () => {
  const { services, catalog, next, pending } = await pluginHarness(), owner = createPluginConfigController(services, catalog);
  const snapshot = { epoch: "epoch", generation: 1, candidate_ref: "candidate-a", plugin_id: "plugin",
    schema_revision: "schema", config_revision: "before", status: "editable", reason: "",
    schema: { type: "object", properties: { name: { type: "string" }, token: { type: "string" } }, "x-shiori-overridden-fields": ["name"] },
    values: { name: "custom" }, protected_fields: [{ path: ["token"], kind: "empty", configured: false, available: false, opaque: false }], atomic_fields: [] };
  const opening = owner.prepareCandidate(pluginEntry());
  (await next("plugin.config.read")).ok(snapshot);
  const target = await opening; assert.ok(target);
  const view = await mountTestComponent(<PluginSchemaSettingsSection owner={owner} target={target} />);
  const debounce = () => act(() => new Promise<void>(resolve => setTimeout(resolve, autosaveDebounceMs + 30)));
  const reset = () => document.querySelector<HTMLButtonElement>('[aria-label="恢复name的默认值"]');
  try {
    await act(() => reset()!.click()); await debounce();
    const patch = await next("plugin.config.patch");
    assert.deepEqual(patch.payload.changes, [{ kind: "unset", path: ["name"], protected_decisions: [] }]);
    await act(() => patch.ok({ operation_id: patch.payload.operation_id, epoch: "epoch", generation: 2, changed: true }));
    const read = await next("plugin.config.read");
    await act(() => read.ok({ ...snapshot, schema: { ...snapshot.schema, "x-shiori-overridden-fields": [] }, values: { name: "default" } }));
    assert.equal(reset(), null);
    assert.equal(document.querySelector<HTMLInputElement>('input[aria-label="name"]')?.value, "default");
    await act(() => owner.editProtected(owner.editorFor(target)!.identity, ["token"], "replace", "sample"));
    await debounce();
    assert.equal(pending.length, 0);
    const confirm = [...document.querySelectorAll("button")].find(button => button.textContent === "确认受保护字段更改");
    assert.ok(confirm); await act(() => confirm.click());
    const protectedPatch = await next("plugin.config.patch");
    assert.deepEqual(protectedPatch.payload.changes, [{ kind: "protected", path: ["token"], edit: { action: "replace", value: "sample" } }]);
    await act(() => protectedPatch.reject(new Error("reply lost")));
    await debounce();
    assert.equal(pending.length, 0);
    assert.ok([...document.querySelectorAll("button")].some(button => button.textContent === "查询保存结果"));
  } finally { await view.cleanup(); owner.dispose(); catalog.dispose(); }
});
