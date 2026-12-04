import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientPackagePreview, ClientPreparedAttachment } from "../api/responses.generated";
import { createClientLeaveGuard } from "../navigation/clientLeaveGuard";
import { testHost, testResource } from "../roles/roleTestHarness";
import { pluginEntry, pluginHarness, testCatalog } from "./pluginTestHarness";
import { createPluginPackageController } from "./pluginPackageController";
import { ClientApiError } from "../api/clientApi";

const preview = (): ClientPackagePreview => ({ preview_id: "preview", attachment_id: "attachment", name: "Plugin", plugin_id: "plugin",
  version: "1.1.0", previous_version: "", action: "install", expires_at: new Date(Date.now() + 86400000).toISOString(),
  expanded_bytes: 100, target_candidate_ref: null, trust_ref: "package-trust" });
const attachment = (): ClientPreparedAttachment => ({ attachment_id: "attachment", purpose: "plugin_package",
  expires_at: preview().expires_at, resource: { ...testResource("attachment-resource"), kind: "file", name: "plugin.zip", mime_type: "application/zip" } });
async function setup() {
  const harness = await pluginHarness(), released: string[] = [], discarded: string[] = [];
  const host = testHost({
    filePolicy: async purpose => ({ purpose, extensions: [".zip"], mime_types: ["application/zip"], max_file_bytes: 32 * 1024 * 1024, max_count: 1, max_image_pixels: 0 }),
    selectFiles: async () => [{ id: "selection", name: "plugin.zip", mime_type: "application/zip", size: 100, previewUrl: null }],
    prepareFile: async (_selection, context) => { assert.deepEqual(context, { purpose: "plugin_package" }); return attachment(); },
    releaseSelection: selection => { released.push(selection.id); },
    discardAttachments: async ids => { discarded.push(...ids); },
  });
  return { ...harness, owner: createPluginPackageController(harness.services, host, harness.catalog), released, discarded };
}

test("lost preview and cancellation replies recover exact ownership before navigation releases the upload", async () => {
  const { owner, catalog, next, pending, released, discarded } = await setup();
  try {
    const picking = owner.pickPackage(), preparing = await next("plugins.packages.preview");
    preparing.reject(new Error("preview response lost")); assert.equal(await picking, false);
    assert.deepEqual(released, ["selection"]); assert.deepEqual(discarded, []);
    assert.equal(owner.editorSource.getSnapshot()[0].unknown, true);
    assert.equal(await owner.pickPackage(), false);
    const recovering = owner.recoverPreview(), describe = await next("plugins.packages.describe");
    assert.deepEqual(describe.payload.selector, { kind: "attempt", operation_id: preparing.payload.operation_id, attachment_id: "attachment" });
    describe.ok({ found: true, status: "preview", preview: preview() }); assert.equal(await recovering, true);
    const guard = createClientLeaveGuard(() => ({ lifetime: "scope", editorSources: [owner.editorSource] }));
    let committed = false;
    const leaving = guard.request({ retainedEditors: [], commit() { committed = true; } });
    const firstDiscard = guard.confirmLeave(), cancellation = await next("plugins.packages.cancel");
    cancellation.reject(new Error("cancel acknowledgement lost")); assert.equal(await firstDiscard, false);
    assert.equal(committed, false); assert.deepEqual(discarded, []);
    const recoveringCancel = owner.recover(String(cancellation.payload.operation_id)), lookup = await next("plugins.operation");
    assert.equal(lookup.payload.operation_id, cancellation.payload.operation_id);
    lookup.ok({ found: true, operation_id: cancellation.payload.operation_id, epoch: "epoch", result: { cancelled: true } });
    assert.equal(await recoveringCancel, true);
    assert.equal(await guard.confirmLeave(), true); assert.equal(await leaving, true);
    assert.deepEqual(discarded, ["attachment"]);
    assert.equal(owner.getSnapshot().draft, null);
    assert.equal(pending.some(call => call.method === "plugins.packages.preview" || call.method === "plugins.packages.cancel" || call.method === "plugins.packages.confirm"), false);
  } finally { owner.dispose(); catalog.dispose(); }
});

test("unknown package confirmation cannot replay after a preview read; accepted journals leave no draft gate", async () => {
  const { owner, catalog, next, pending, discarded } = await setup();
  try {
    const picking = owner.pickPackage(); (await next("plugins.packages.preview")).ok({ preview: preview() }); await picking;
    const confirming = owner.confirm(), write = await next("plugins.packages.confirm");
    write.reject(new Error("confirmation lost")); assert.equal(await confirming, false);
    const describing = owner.recoverPreview();
    (await next("plugins.packages.describe")).ok({ found: true, status: "preview", preview: preview() }); await describing;
    assert.equal(await owner.confirm(), false);
    const recovering = owner.recover(String(write.payload.operation_id)), lookup = await next("plugins.operation");
    assert.equal(lookup.payload.operation_id, write.payload.operation_id);
    lookup.ok({ found: true, operation_id: write.payload.operation_id, epoch: "epoch", result: {
      operation_id: write.payload.operation_id, plugin_id: "plugin", status: "pending", restart_required: true,
    } });
    (await next("plugins.catalog")).reject(new Error("catalog read failed"));
    assert.equal(await recovering, true);
    assert.equal(owner.getSnapshot().draft, null);
    assert.equal(owner.editorSource.getSnapshot().some(editor => editor.dirty || editor.pending || editor.unknown), false);
    assert.deepEqual(discarded, ["attachment"]);
    assert.match(owner.getSnapshot().notice, /重启 Windows Shiori/);
    assert.equal(pending.some(call => call.method === "plugins.packages.confirm" || call.method === "plugins.packages.cancel"), false);
  } finally { owner.dispose(); catalog.dispose(); }
});

test("uninstall preserves the exact candidate and original delete-data intent across unknown close and reopen", async () => {
  const { owner, catalog, next, pending } = await setup();
  try {
    owner.requestUninstall(pluginEntry()); owner.setDeleteData(true);
    const removing = owner.uninstall(), write = await next("plugins.packages.uninstall");
    assert.equal(write.payload.candidate_ref, "candidate-a"); assert.equal(write.payload.delete_data, true);
    write.reject(new Error("receipt lost")); await removing;
    owner.closeUninstall(); owner.requestUninstall(pluginEntry());
    assert.equal(owner.getSnapshot().uninstall?.deleteData, true);
    assert.equal(owner.getSnapshot().uninstall?.operationId, write.payload.operation_id);
    assert.equal(await owner.uninstall(), false);
    const recovering = owner.recover(String(write.payload.operation_id)), lookup = await next("plugins.operation");
    lookup.ok({ found: true, operation_id: write.payload.operation_id, epoch: "epoch", result: {
      operation_id: write.payload.operation_id, plugin_id: "plugin", status: "pending", restart_required: true,
    } });
    (await next("plugins.catalog")).ok(testCatalog([{ ...pluginEntry(), can_uninstall: false, pending: { action: "uninstall", version: "", status: "pending", error: "" } }]));
    assert.equal(await recovering, true);
    assert.equal(owner.getSnapshot().uninstall, null);
    assert.equal(owner.editorSource.getSnapshot().some(editor => editor.dirty || editor.pending || editor.unknown), false);
    assert.equal(pending.some(call => call.method === "plugins.packages.uninstall"), false);
  } finally { owner.dispose(); catalog.dispose(); }
});

test("a partial uninstall receipt reports committed disable and permits only a new explicitly confirmed uninstall", async () => {
  const { owner, catalog, next, pending } = await setup();
  try {
    owner.requestUninstall(pluginEntry());
    const removing = owner.uninstall(), write = await next("plugins.packages.uninstall");
    write.reject(new ClientApiError("卸载未完成", "plugin_operation_partial")); await removing;
    const recovering = owner.recover(String(write.payload.operation_id)), lookup = await next("plugins.operation");
    lookup.ok({ found: true, operation_id: write.payload.operation_id, epoch: "epoch", result: {
      operation_id: write.payload.operation_id, epoch: "epoch", generation: 2, changed: true, restart_required: false, activation: "disabled",
    } });
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(owner.getSnapshot().operations[0].unknown, false);
    (await next("plugins.catalog")).ok({ ...testCatalog(), generation: 2 });
    assert.equal(await recovering, true);
    assert.equal(owner.getSnapshot().uninstall, null);
    assert.equal(owner.getSnapshot().notice, "已禁用，卸载未排队");
    assert.equal(pending.some(call => call.method === "plugins.packages.uninstall"), false);
    owner.requestUninstall(catalog.getSnapshot().catalog!.plugins[0]);
    const retry = owner.uninstall(), nextWrite = await next("plugins.packages.uninstall");
    assert.notEqual(nextWrite.payload.operation_id, write.payload.operation_id);
    assert.equal(nextWrite.payload.expected_generation, 2);
    nextWrite.reject(new ClientApiError("拒绝", "test_rejection", "rejected")); await retry;
    owner.closeUninstall();
  } finally { owner.dispose(); catalog.dispose(); }
});

test("explicit leave closes an unknown local preparation but preserves the submitted operation receipt identity", async () => {
  const { owner, catalog, next, pending, discarded } = await setup();
  try {
    const picking = owner.pickPackage(); (await next("plugins.packages.preview")).ok({ preview: preview() }); await picking;
    const confirming = owner.confirm(), write = await next("plugins.packages.confirm");
    write.reject(new Error("original acknowledgement lost")); await confirming;
    const guard = createClientLeaveGuard(() => ({ lifetime: "scope", editorSources: [owner.editorSource] }));
    const cancelledLeave = guard.request({ retainedEditors: [], commit() {} });
    assert.equal(guard.getSnapshot()?.unknown, true);
    guard.cancelLeave(); assert.equal(await cancelledLeave, false);
    assert.ok(owner.getSnapshot().draft);
    let committed = false;
    const leaving = guard.request({ retainedEditors: [], commit() { committed = true; } });
    assert.equal(await guard.confirmLeave(), true); assert.equal(await leaving, true); assert.equal(committed, true);
    assert.equal(owner.getSnapshot().draft, null); assert.deepEqual(discarded, ["attachment"]);
    assert.equal(owner.getSnapshot().operations[0].id, write.payload.operation_id);
    assert.equal(owner.getSnapshot().operations[0].unknown, true);
    assert.match(owner.getSnapshot().notice, /原操作结果仍未知/);
    assert.equal(pending.some(call => call.method === "plugins.packages.cancel" || call.method === "plugins.packages.confirm"), false);
    const recovering = owner.recover(String(write.payload.operation_id)), lookup = await next("plugins.operation");
    lookup.ok({ found: true, operation_id: write.payload.operation_id, epoch: "epoch", result: {
      operation_id: write.payload.operation_id, plugin_id: "plugin", status: "pending", restart_required: true,
    } });
    (await next("plugins.catalog")).ok(testCatalog()); assert.equal(await recovering, true);
    assert.equal(owner.getSnapshot().operations[0].unknown, false);
  } finally { owner.dispose(); catalog.dispose(); }
});
