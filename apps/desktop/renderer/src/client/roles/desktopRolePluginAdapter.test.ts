import assert from "node:assert/strict";
import { test } from "node:test";
import type { ClientRole } from "../../../../../client/src/api/responses.generated";
import { createClientApi } from "../../../../../client/src/api/clientApi";
import { createClientResources } from "../../../../../client/src/resources/clientResources";
import { createClientSessionStore } from "../../../../../client/src/session/clientSessionStore";
import { createRoleEditorStore } from "../../../../../client/src/roles/roleEditorStore";
import { matchesClientSchema, type LocalRoleUpdateRequest } from "../../../../src/bridge/clientResources.generated";
import { pluginRoleSettingsRegistry } from "../../plugins/pluginFeatureRegistry";
import { resetPluginEnabledStateForTests, setPluginEnabledSnapshot } from "../../plugins/pluginEnabledStateStore";
import { createDesktopRolePluginAdapter } from "./desktopRolePluginAdapter";

function sampleRole(): ClientRole {
  return { id: "joye", name: "Joye", description: "", system_prompt: "rules", background: "", memory_init_state: {},
    profile: { version: 1, character: { profile: "", personality: "", behavior_rules: "rules", response_constraints: "", nickname: "" } },
    runtime_config: { private_other: "keep", runtime_flag: false }, plugin_state: { atomic: { enabled: false }, rpc: { enabled: false }, first: { enabled: false, limit: 1 }, second: { enabled: false } },
    avatar: null, avatar_abs: null, chat_background: null, chat_background_abs: null, illustrations: [], illustrations_abs: [],
    asset_categories: [], asset_category_bindings: {}, created_at: "", updated_at: "" };
}
function isLocalUpdate(value: unknown): value is LocalRoleUpdateRequest { return matchesClientSchema("LocalRoleUpdateRequest", value); }
function fixture() {
  let persisted = sampleRole();
  const writes: LocalRoleUpdateRequest[] = [];
  const request = createClientApi(async () => { throw new Error("RPC-only retry must not resend the core"); }).request;
  const values = new Map<string, string>();
  const storage: Storage = { get length() { return values.size; }, clear: () => values.clear(), key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); }, removeItem: key => { values.delete(key); } };
  const services = { request, resources: createClientResources(), sessions: createClientSessionStore({ request, storage, scope: () => "instance:device" }) };
  services.sessions.setRoles([persisted]);
  const plugins = createDesktopRolePluginAdapter(services, async ({ method, payload }) => {
    assert.equal(method, "roles.updateLocal"); assert.ok(isLocalUpdate(payload)); writes.push(payload);
    persisted = { ...persisted, name: payload.update.fields?.name ?? persisted.name,
      runtime_config: { ...persisted.runtime_config, ...payload.runtime_set },
      plugin_state: { ...persisted.plugin_state, ...payload.plugin_drafts },
      avatar: payload.update.avatar_attachment_id ? "avatar.png" : persisted.avatar };
    return { id: "updated", type: "response", method, error: null, payload: { role: persisted } };
  });
  const editor = createRoleEditorStore(services, plugins);
  const unsubscribe = services.sessions.subscribe(editor.observe); editor.open("joye");
  return { editor, writes, services, cleanup: unsubscribe, get persisted() { return persisted; } };
}

test("core and atomic plugin state survive RPC failure; retry does not resend the prepared avatar or runtime snapshot", async () => {
  let failing = true, effects = 0;
  pluginRoleSettingsRegistry.register({ pluginId: "runtime", Component: () => null,
    read: state => ({ enabled: state.runtime_flag }), write: (state, values) => ({ ...state, runtime_flag: values.enabled }) });
  pluginRoleSettingsRegistry.register({ pluginId: "atomic", storage: "plugin", Component: () => null, read: state => state,
    afterSave: async () => { effects++; throw new Error("effect failed"); } });
  pluginRoleSettingsRegistry.register({ pluginId: "rpc", storage: "plugin", Component: () => null, read: state => state,
    save: async (_id, values) => { if (failing) throw new Error("provider unavailable"); return values; } });
  setPluginEnabledSnapshot(["runtime", "atomic", "rpc"].map(id => ({ id, enabled: true, state: "ACTIVE" })));
  const h = fixture();
  try {
    h.editor.update(draft => ({ ...draft, name: "Saved name", avatarSource: "prepared-avatar",
      pluginSettings: { runtime: { enabled: true }, atomic: { enabled: true }, rpc: { enabled: true } } }));
    assert.equal(await h.editor.save(), false);
    assert.equal(h.persisted.name, "Saved name"); assert.equal(h.persisted.avatar, "avatar.png");
    assert.deepEqual(h.writes[0].runtime_set, { runtime_flag: true });
    assert.equal(h.persisted.runtime_config.private_other, "keep");
    assert.equal(h.editor.getSnapshot().draft.avatarSource, "");
    assert.equal(h.editor.getSnapshot().draft.pluginSettings.rpc.enabled, true);
    assert.equal(h.editor.getSnapshot().role?.plugin_state.rpc.enabled, false);
    assert.match(h.editor.getSnapshot().error, /provider unavailable/);
    assert.match(h.editor.getSnapshot().error, /effect failed/);
    assert.equal(h.editor.dirty(), true); assert.equal(effects, 1);
    failing = false; assert.equal(await h.editor.save(), true);
    assert.equal(h.writes.length, 1); assert.equal(effects, 1); assert.equal(h.editor.dirty(), false);
    assert.equal(h.services.sessions.getSnapshot().roles[0].plugin_state.rpc.enabled, true);
  } finally {
    h.cleanup(); for (const id of ["runtime", "atomic", "rpc"]) pluginRoleSettingsRegistry.unregister(id); resetPluginEnabledStateForTests();
  }
});

test("partial RPC acknowledgment retires only that plugin's submitted fields and preserves typing made while it was saving", async () => {
  let finish!: () => void;
  const wait = new Promise<void>(resolve => { finish = resolve; });
  let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  pluginRoleSettingsRegistry.register({ pluginId: "first", storage: "plugin", Component: () => null, read: state => state,
    save: async () => { entered(); await wait; return { enabled: false, limit: 1 }; } });
  pluginRoleSettingsRegistry.register({ pluginId: "second", storage: "plugin", Component: () => null, read: state => state,
    save: async () => { throw new Error("second failed"); } });
  setPluginEnabledSnapshot(["first", "second"].map(id => ({ id, enabled: true, state: "ACTIVE" })));
  const h = fixture();
  try {
    h.editor.update(draft => ({ ...draft, pluginSettings: { first: { enabled: true, limit: 2 }, second: { enabled: true } } }));
    const saving = h.editor.save(); await started;
    h.editor.update(draft => ({ ...draft, pluginSettings: { ...draft.pluginSettings, first: { ...draft.pluginSettings.first, limit: 3 } } }));
    finish(); assert.equal(await saving, false);
    assert.deepEqual(h.editor.getSnapshot().draft.pluginSettings.first, { enabled: false, limit: 3 });
    assert.deepEqual(h.editor.getSnapshot().draft.pluginSettings.second, { enabled: true });
    assert.deepEqual(h.editor.getSnapshot().role?.plugin_state.first, { enabled: false, limit: 1 });
    assert.equal(h.editor.getSnapshot().saving, false); assert.equal(h.editor.dirty(), true);
  } finally { h.cleanup(); for (const id of ["first", "second"]) pluginRoleSettingsRegistry.unregister(id); resetPluginEnabledStateForTests(); }
});
