import { createChatContextOwner } from "../../../../client/src/chat/chatContextOwner";
import assert from "node:assert/strict";
import { test } from "node:test";
import { act, useEffect } from "react";
import { useRolePluginRefresh } from "./useRolePluginRefresh";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { ClientRole } from "../../../../client/src/api/responses.generated";
import { createClientApi } from "../../../../client/src/api/clientApi";
import { createClientResources } from "../../../../client/src/resources/clientResources";
import { createClientSessionStore } from "../../../../client/src/session/clientSessionStore";
import { useRoleEditor } from "../../../../client/src/roles/useRoleEditor";
import { createDesktopRolePluginAdapter } from "../client/roles/desktopRolePluginAdapter";
import { clientRoleFixture } from "../shared/testing/clientRoles";
import { pluginRoleSettingsRegistry } from "../plugins/pluginFeatureRegistry";
import { buildPluginRoleDraftUpdates } from "../plugins/pluginRoleSettings";
import { resetPluginEnabledStateForTests, setPluginEnabledSnapshot } from "../plugins/pluginEnabledStateStore";

async function fixture(enabled = true) {
  pluginRoleSettingsRegistry.register({ pluginId: "sample", storage: "plugin", Component: () => null, read: state => ({ enabled: state.enabled === true }) });
  setPluginEnabledSnapshot([{ id: "sample", enabled, state: enabled ? "ACTIVE" : "DISABLED" }]);
  let persisted = clientRoleFixture({ plugin_state: enabled ? { sample: { enabled: true, available: true } } : {} });
  let waiting: Promise<ClientRole[]> | null = null, reads = 0;
  const api = createClientApi(async method => {
    assert.equal(method, "roles.list"); reads++;
    const pending = waiting; waiting = null;
    return { id: "roles", type: "response", method, payload: { roles: pending ? await pending : [persisted] }, error: null };
  });
  const view = await mountTestComponent(null);
  const sessions = createClientSessionStore({ request: api.request, storage: window.localStorage, scope: () => "instance:device" });
  const services = { context: createChatContextOwner({ request: api.request, sessions }), request: api.request, sessions, subscribeEvents: sessions.subscribeEvents, resources: createClientResources() };
  const plugins = createDesktopRolePluginAdapter(services);
  await sessions.refreshRoles();
  let editor!: ReturnType<typeof useRoleEditor>, refresh!: () => Promise<void>;
  function Harness() {
    editor = useRoleEditor({ services, plugins, lifetime: "instance:device" });
    const open = editor.open;
    useEffect(() => { open("mira"); }, [open]);
    refresh = useRolePluginRefresh({ editor, services, reportError: message => { throw new Error(message); } });
    return <span>{editor.draft.name}</span>;
  }
  await view.render(<Harness />);
  return { get editor() { return editor; }, get persisted() { return persisted; }, get reads() { return reads; }, refresh: () => refresh(),
    persist(enabled: boolean) { persisted = { ...persisted, plugin_state: { sample: { enabled, available: enabled } } }; },
    delay(promise: Promise<ClientRole[]>) { waiting = promise; },
    async cleanup() { await view.cleanup(); pluginRoleSettingsRegistry.unregister("sample"); resetPluginEnabledStateForTests(); },
  };
}

test("plugin asset refresh updates untouched plugin fields while retaining unsaved profile edits", async () => {
  const h = await fixture();
  try {
    await act(async () => h.editor.updateForm(draft => ({ ...draft, name: "Unsaved name" })));
    h.persist(false); await act(async () => { await h.refresh(); });
    assert.deepEqual(h.editor.draft.pluginSettings.sample, { enabled: false });
    assert.equal(h.editor.draft.name, "Unsaved name");
    assert.deepEqual(buildPluginRoleDraftUpdates(h.editor.draft.pluginSettings, h.persisted.plugin_state), {});
  } finally { await h.cleanup(); }
});

test("enabling a plugin reloads its missing projection without resetting an already edited draft on an identical roster", async () => {
  const h = await fixture(false);
  try {
    assert.equal(h.editor.draft.pluginSettings.sample, undefined);
    h.persist(true);
    await act(async () => setPluginEnabledSnapshot([{ id: "sample", enabled: true, state: "ACTIVE" }]));
    assert.deepEqual(h.editor.draft.pluginSettings.sample, { enabled: true });
    const reads = h.reads;
    await act(async () => h.editor.updateForm(draft => ({ ...draft, pluginSettings: { sample: { enabled: false } } })));
    await act(async () => setPluginEnabledSnapshot([{ id: "sample", enabled: true, state: "ACTIVE" }]));
    assert.deepEqual(h.editor.draft.pluginSettings.sample, { enabled: false });
    assert.equal(h.reads, reads);
  } finally { await h.cleanup(); }
});

test("a late projection refresh keeps newer edits through the actual shared editor", async () => {
  const h = await fixture();
  try {
    let finish!: (roles: ClientRole[]) => void;
    h.delay(new Promise(resolve => { finish = resolve; }));
    let refresh!: Promise<void>;
    await act(async () => { refresh = h.refresh(); });
    await act(async () => h.editor.updateForm(draft => ({ ...draft, pluginSettings: { sample: { enabled: false } } })));
    await act(async () => { finish([h.persisted]); await refresh; });
    assert.deepEqual(h.editor.draft.pluginSettings.sample, { enabled: false });
    assert.equal(h.editor.dirty, true);
  } finally { await h.cleanup(); }
});
