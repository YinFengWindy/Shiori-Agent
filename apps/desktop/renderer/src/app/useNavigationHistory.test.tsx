import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { act, useEffect, useMemo, useRef, useState } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { useSettingsSubsectionMemory } from "../settings/useSettingsSubsectionMemory";
import { useNavigationHistory } from "./useNavigationHistory";
import type { AppMainView } from "../shared/types";
import type { SettingsSectionId } from "../settings/SettingsSidebar";
import type { ClientRole as RoleRecord } from "../../../../client/src/api/responses.generated";
import { clientRoleFixture } from "../shared/testing/clientRoles";
import { useClientNavigation, type ClientEditorIdentity } from "../../../../client/src/navigation/ClientNavigation";

type HarnessApi = ReturnType<typeof useNavigationHistory> & {
  mainView: AppMainView;
  settingsSection: SettingsSectionId;
  activeSettingsSubsections: Record<string, string>;
  draft: string;
  editDraft(value: string): void;
  navigation: ReturnType<typeof useClientNavigation>;
  identities: Map<string, ClientEditorIdentity>;
};

function Harness({ capture, roles = [] }: { capture: (api: HarnessApi) => void; roles?: RoleRecord[] }) {
  const [mainView, setMainView] = useState<AppMainView>({ kind: "chat" });
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>("models");
  const settingsSubsectionMemory = useSettingsSubsectionMemory();
  const activeRoleIdRef = useRef("");
  const lastNonSettingsViewRef = useRef<AppMainView>({ kind: "chat" });
  const [draft, editDraft] = useState("saved");
  const [identities] = useState(() => new Map(roles.map(role => [role.id, { key: `role:${role.id}:edit`, lifetime: 1 }])));
  const editorSources = useMemo(() => {
    const identity = mainView.kind === "role-detail" || mainView.kind === "role-assets" ? identities.get(mainView.roleId) : undefined;
    const snapshot = identity ? [{ identity, label: mainView.kind === "role-detail" || mainView.kind === "role-assets" ? mainView.roleId : "", dirty: draft !== "saved", pending: false, unknown: false, discard: () => editDraft("saved") }] : [];
    return [{ getSnapshot: () => snapshot, subscribe: () => () => {} }];
  }, [mainView, draft, identities]);
  const navigation = useClientNavigation({ lifetime: "desktop-history-test", editorSources });

  const api = useNavigationHistory({
    mainView,
    settingsSection,
    settingsSubsectionMemory,
    activeRoleIdRef,
    lastNonSettingsViewRef,
    roles,
    setSettingsSection,
    revealSidebar: () => undefined,
    setMainView,
    applyRoleSnapshot: () => editDraft("saved"),
    openRoleEditor: () => {},
  });

  capture({ ...api, mainView, settingsSection, activeSettingsSubsections: settingsSubsectionMemory.activeSubsections, draft, editDraft, navigation, identities });
  return null;
}

async function mountHarness(roles: RoleRecord[] = []) {
  let latest!: HarnessApi;
  const view = await mountTestComponent(<Harness roles={roles} capture={(api) => { latest = api; }} />);
  // A plain getter would be evaluated once at destructuring time by callers
  // doing `const { api } = await mountHarness()` — a function keeps every
  // read live against whatever the most recent render captured.
  return { view, api: () => latest };
}

describe("useNavigationHistory settings subtab memory (issue #230 AC 4)", () => {
  it("restores the captured plugin candidate and schema instead of selecting a later same-ID configuration", async () => {
    const { view, api } = await mountHarness(), openRole = async () => true;
    const original = { epoch: "epoch", candidateRef: "candidate", schemaRevision: "original" };
    const changed = { ...original, schemaRevision: "replacement" };
    try {
      await act(async () => api().openSettingsWorkspace("plugins", { subsectionId: "schema-plugin", pluginConfig: original }));
      await act(async () => api().openChatView());
      assert.equal(api().pluginConfigTarget, null);
      assert.deepEqual(api().peekHistory("back")?.pluginConfig, original);
      await act(async () => api().openSettingsWorkspace("plugins", { subsectionId: "schema-plugin", pluginConfig: changed }));
      await act(async () => api().navigateHistory("back", openRole));
      await act(async () => api().navigateHistory("back", openRole));
      assert.deepEqual(api().pluginConfigTarget, original);
      await act(async () => api().navigateHistory("forward", openRole));
      await act(async () => api().navigateHistory("forward", openRole));
      assert.deepEqual(api().pluginConfigTarget, changed);
      await act(async () => api().updateSettingsSubsection("plugins", "list"));
      assert.equal(api().pluginConfigTarget, null);
      await act(async () => api().openSettingsWorkspace("models"));
      assert.equal(api().peekHistory("back")?.pluginConfig, undefined);
      await act(async () => api().openSettingsWorkspace("plugins", { subsectionId: "list", pluginEntryRef: "original-entry" }));
      await act(async () => api().openChatView());
      assert.equal(api().pluginEntryRef, null);
      await act(async () => api().navigateHistory("back", openRole));
      assert.equal(api().pluginEntryRef, "original-entry");
      await act(async () => api().updateSettingsSubsection("plugins", "list"));
      assert.equal(api().pluginEntryRef, null);
    } finally { await view.cleanup(); }
  });
  it("preserves same-role edits through history and leaves destination/index untouched when a different route is cancelled", async () => {
    const role = clientRoleFixture();
    const { view, api } = await mountHarness([role]);
    let opens = 0;
    const openRole = async () => { opens++; return true; };
    const navigate = (direction: "back" | "forward") => {
      const entry = api().peekHistory(direction);
      assert.ok(entry);
      return api().navigation.request({
        retainedEditors: entry.view.kind === "role-detail" || entry.view.kind === "role-assets" ? [api().identities.get(entry.view.roleId)!] : [],
        commit: () => api().navigateHistory(direction, openRole),
      });
    };
    try {
      await act(async () => api().openSettingsWorkspace("models"));
      await act(async () => api().openRoleWorkspace({ kind: "role-detail", roleId: role.id }));
      await act(async () => api().openRoleWorkspace({ kind: "role-assets", roleId: role.id }));
      await act(async () => api().editDraft("unsaved role edits"));
      await act(async () => { await navigate("back"); });
      assert.deepEqual(api().mainView, { kind: "role-detail", roleId: role.id });
      assert.equal(api().draft, "unsaved role edits");
      assert.equal(opens, 0);
      await act(async () => { await navigate("forward"); });
      assert.equal(api().draft, "unsaved role edits");
      assert.equal(opens, 0);
      await act(async () => { await navigate("back"); });
      let pending!: Promise<boolean>;
      await act(async () => { pending = navigate("back"); });
      assert.equal(api().mainView.kind, "role-detail");
      assert.equal(api().peekHistory("back")?.view.kind, "settings");
      await act(async () => api().navigation.cancelLeave());
      assert.equal(await pending, false);
      assert.equal(api().draft, "unsaved role edits");
      assert.equal(api().peekHistory("back")?.view.kind, "settings");
      await act(async () => { pending = navigate("back"); });
      await act(async () => { await api().navigation.confirmLeave(); });
      assert.equal(await pending, true);
      assert.equal(api().mainView.kind, "settings");
      assert.equal(api().draft, "saved");
    } finally { await view.cleanup(); }
  });
  it("keeps each section's own last subtab independent when switching between sections", async () => {
    const { view, api } = await mountHarness();
    try {
      await act(async () => { api().updateSettingsSubsection("models", "catalog"); });
      await act(async () => { api().updateSettingsSubsection("memory", "embedding"); });
      await act(async () => { api().updateSettingsSubsection("models", "catalog"); });

      assert.equal(api().activeSettingsSubsections.models, "catalog");
      assert.equal(api().activeSettingsSubsections.memory, "embedding");
    } finally { await view.cleanup(); }
  });

  it("restores the exact subtab that was active when the user navigated away, via back/forward", async () => {
    const openRole = async () => true;
    const { view, api } = await mountHarness();
    try {
      // Visit 「插件」, pick the "novelai" subtab, then push a second entry.
      await act(async () => { api().openSettingsWorkspace("plugins"); });
      await act(async () => { api().updateSettingsSubsection("plugins", "novelai"); });
      await act(async () => { api().openSettingsWorkspace("about"); });
      assert.equal(api().settingsSection, "about");

      await act(async () => { await api().navigateHistory("back", openRole); });

      assert.equal(api().settingsSection, "plugins");
      assert.equal(api().activeSettingsSubsections.plugins, "novelai");
    } finally { await view.cleanup(); }
  });

  it("opens a section directly on a given subtab and records it for back/forward", async () => {
    const openRole = async () => true;
    const { view, api } = await mountHarness();
    try {
      await act(async () => { api().openSettingsWorkspace("plugins", { subsectionId: "feishu" }); });
      assert.equal(api().settingsSection, "plugins");
      assert.equal(api().activeSettingsSubsections.plugins, "feishu");

      await act(async () => { api().updateSettingsSubsection("plugins", "novelai"); });
      await act(async () => { api().openSettingsWorkspace("about"); });
      await act(async () => { await api().navigateHistory("back", openRole); });
      assert.equal(api().activeSettingsSubsections.plugins, "novelai");
    } finally { await view.cleanup(); }
  });

  it("switches away and back to a different subtab of the same section across two visits", async () => {
    const openRole = async () => true;
    const { view, api } = await mountHarness();
    try {
      await act(async () => { api().openSettingsWorkspace("plugins"); });
      await act(async () => { api().updateSettingsSubsection("plugins", "novelai"); });
      await act(async () => { api().openSettingsWorkspace("about"); });
      await act(async () => { api().openSettingsWorkspace("plugins"); });
      await act(async () => { api().updateSettingsSubsection("plugins", "qqbot"); });
      await act(async () => { api().openSettingsWorkspace("about"); });

      // Two backs: first lands on the second 「插件」 visit (qqbot), second
      // lands on 「关于」, in between — walk back once more to the first visit.
      await act(async () => { await api().navigateHistory("back", openRole); });
      assert.equal(api().settingsSection, "plugins");
      assert.equal(api().activeSettingsSubsections.plugins, "qqbot");

      await act(async () => { await api().navigateHistory("back", openRole); });
      await act(async () => { await api().navigateHistory("back", openRole); });
      assert.equal(api().settingsSection, "plugins");
      assert.equal(api().activeSettingsSubsections.plugins, "novelai");
    } finally { await view.cleanup(); }
  });
});

it("cached message navigation records settings and detail returns only after the whole leave guard accepts", async () => {
  const { createDesktopRoleNavigation } = await import("./desktopRoleNavigation");
  const { createClientSessionStore } = await import("../../../../client/src/session/clientSessionStore");
  const { createClientApi } = await import("../../../../client/src/api/clientApi");
  const role = clientRoleFixture();
  let latest!: ReturnType<typeof useNavigationHistory> & { view: AppMainView; open(): Promise<boolean>; guard: ReturnType<typeof useClientNavigation> };
  function CachedHarness() {
    const [mainView, setMainView] = useState<AppMainView>({ kind: "chat" });
    const [section, setSection] = useState<SettingsSectionId>("models");
    const [roleId, setRoleId] = useState(role.id);
    const activeRoleIdRef = useLatestRef(roleId), mainViewRef = useLatestRef(mainView);
    const [store] = useState(() => {
      const request = createClientApi(async () => { throw new Error("cached navigation must not perform a session read"); }).request;
      const owner = createClientSessionStore({ request, scope: () => "cached-history", storage: window.localStorage });
      owner.setRoles([role]);
      owner.updateSession(role.id, () => ({ key: `role:${role.id}`, created_at: "", updated_at: "", last_consolidated: 0, metadata: {}, messages: [] }));
      return owner;
    });
    const history = useNavigationHistory({ mainView, settingsSection: section, settingsSubsectionMemory: useSettingsSubsectionMemory(),
      activeRoleIdRef, lastNonSettingsViewRef: useRef<AppMainView>({ kind: "chat" }), roles: [role],
      setSettingsSection: setSection, revealSidebar() {}, setMainView, applyRoleSnapshot: item => setRoleId(item.id), openRoleEditor() {} });
    const [identity] = useState(() => ({ key: `role:${role.id}:edit`, lifetime: 1 }));
    const editorSources = useMemo(() => {
      const snapshot = mainView.kind === "role-detail" ? [{ identity, label: role.name, dirty: true, pending: false, unknown: false, discard() { snapshot[0].dirty = false; } }] : [];
      return [{ getSnapshot: () => snapshot, subscribe: () => () => {} }];
    }, [mainView, identity]);
    const guard = useClientNavigation({ lifetime: "cached-history", editorSources });
    const openRoleRequestIdRef = useRef(0);
    const latestCallbacks = useLatestRef({ ...history, applyRoleSnapshot: (item: RoleRecord) => setRoleId(item.id) });
    useEffect(() => {
    const roleNavigation = createDesktopRoleNavigation({ store, activeRoleIdRef, mainViewRef, openRoleRequestIdRef,
      setActiveRoleId: setRoleId, applyRoleSnapshot: item => setRoleId(item.id), ...history,
      latestCallbacks,
      feedback: { error(message) { throw new Error(message); }, info() {}, success() {}, warning() {} } });
    latest = { ...history, view: mainView, guard, open: () => guard.request({ retainedEditors: [],
      commit: async () => { await roleNavigation.openMessageRole(role.id, () => true, history.openChatView); } }) };
    }, [store, activeRoleIdRef, mainViewRef, history, latestCallbacks, mainView, guard]);
    return null;
  }
  const view = await mountTestComponent(<CachedHarness />);
  const api = () => latest;
  try {
    await act(() => api().openSettingsWorkspace("models"));
    await act(async () => { assert.equal(await api().open(), true); });
    assert.equal(api().view.kind, "chat");
    assert.equal(api().peekHistory("back")?.view.kind, "settings");
    await act(() => api().openRoleWorkspace({ kind: "role-detail", roleId: role.id }));
    let pending!: Promise<boolean>;
    await act(() => { pending = api().open(); });
    assert.equal(api().view.kind, "role-detail");
    await act(() => api().guard.cancelLeave());
    assert.equal(await pending, false);
    await act(() => { pending = api().open(); });
    await act(async () => { await api().guard.confirmLeave(); });
    assert.equal(await pending, true); assert.equal(api().view.kind, "chat");
    assert.deepEqual(api().peekHistory("back")?.view, { kind: "role-detail", roleId: role.id });
  } finally { await view.cleanup(); }
});
