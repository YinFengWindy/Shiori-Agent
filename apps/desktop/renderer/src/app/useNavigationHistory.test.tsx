import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { act, useRef, useState } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { useSettingsSubsectionMemory } from "../settings/useSettingsSubsectionMemory";
import { useNavigationHistory } from "./useNavigationHistory";
import type { AppMainView } from "../shared/types";
import type { SettingsSectionId } from "../settings/SettingsSidebar";
import type { RoleRecord } from "@yinfengwindy/shiori-sdk";
import { useClientNavigation } from "../../../../client/src/navigation/ClientNavigation";

type HarnessApi = ReturnType<typeof useNavigationHistory> & {
  mainView: AppMainView;
  settingsSection: SettingsSectionId;
  activeSettingsSubsections: Record<string, string>;
  draft: string;
  editDraft(value: string): void;
  navigation: ReturnType<typeof useClientNavigation>;
};

function Harness({ capture, roles = [] }: { capture: (api: HarnessApi) => void; roles?: RoleRecord[] }) {
  const [mainView, setMainView] = useState<AppMainView>({ kind: "chat" });
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>("models");
  const settingsSubsectionMemory = useSettingsSubsectionMemory();
  const activeRoleIdRef = useRef("");
  const lastNonSettingsViewRef = useRef<AppMainView>({ kind: "chat" });
  const [draft, editDraft] = useState("saved");
  const navigation = useClientNavigation({ lifetime: "desktop-history-test", editor:
    mainView.kind === "role-detail" || mainView.kind === "role-assets" ? {
      key: `role:${mainView.roleId}:edit`, lifetime: 1, label: mainView.roleId,
      dirty: draft !== "saved", discard: () => editDraft("saved"),
    } : null });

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
  });

  capture({ ...api, mainView, settingsSection, activeSettingsSubsections: settingsSubsectionMemory.activeSubsections, draft, editDraft, navigation });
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
  it("preserves same-role edits through history and leaves destination/index untouched when a different route is cancelled", async () => {
    const role: RoleRecord = { id: "mira", name: "Mira", description: "", system_prompt: "", runtime_config: {}, avatar: null, avatar_abs: null,
      chat_background: null, chat_background_abs: null, illustrations: [], illustrations_abs: [], asset_categories: [], asset_category_bindings: {}, created_at: "", updated_at: "" };
    const { view, api } = await mountHarness([role]);
    let opens = 0;
    const openRole = async () => { opens++; return true; };
    const navigate = (direction: "back" | "forward") => {
      const entry = api().peekHistory(direction);
      assert.ok(entry);
      return api().navigation.request({
        nextDraftKey: entry.view.kind === "role-detail" || entry.view.kind === "role-assets" ? `role:${entry.view.roleId}:edit` : null,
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
