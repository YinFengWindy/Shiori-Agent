import type { ClientRole as RoleRecord } from "../../../../client/src/api/responses.generated";
import { completeTestRole } from "../../../../client/src/roles/roleTestHarness";
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { act, useState } from "react";
import { renderToStaticMarkup as renderRaw } from "react-dom/server";
import {roleTestProviders} from "../../../../client/src/roles/roleComponentTestHarness";
const renderToStaticMarkup=(element:React.ReactNode)=>renderRaw(roleTestProviders(element));
import { changeInputValue, chooseSelectOption } from "@yinfengwindy/shiori-sdk/testing";
import { mountRoleComponent as mountTestComponent } from "../../../../client/src/roles/roleComponentTestHarness";
import { createEmptyRoleForm } from "../app/appState";
import { resetPluginEnabledStateForTests, setPluginEnabledSnapshot } from "../plugins/pluginEnabledStateStore";
import type { DesktopApi } from "../../../src/bridge/shared";
import type { RoleFormState } from "../shared/types";
import { DesktopRoleDetailPage as RoleDetailPage } from "../client/roles/DesktopRoleDetailPage";
import { pluginRoleSettingsRegistry } from "../plugins/pluginFeatureRegistry";
import { affectionUiRegistry } from "../plugins/affectionUiRegistry";
import type { PluginRoleSettingsProps } from "@yinfengwindy/shiori-sdk";
import { proactiveRoleSettings } from "../../../../../plugins/proactive/ui/roleSettings";
import { readRoleProactiveForm } from "../../../../../plugins/proactive/ui/roleProactiveDefaults";
import { useAccountsController } from "../../../../client/src/accounts/useAccounts";
import { useClientApplication } from "../../../../client/src/application/ClientApplication";
type PageProps = Parameters<typeof RoleDetailPage>[0];
function TestRoleDetailPage(props: Omit<PageProps, "accountsOwner" | "retainedRoleEditors" | "onRequestTabChange">) {
    const owner = useAccountsController(useClientApplication(), false);
    return <RoleDetailPage {...props} accountsOwner={owner} retainedRoleEditors={() => owner.retainedEditors(props.activeRoleId)} onRequestTabChange={async (_next, commit) => { commit(); return true; }} />;
}
function pageElement(overrides: Partial<PageProps> = {}) {
    return (<TestRoleDetailPage activeRole={null} activeRoleId="role-1" bridgeReady previewAvatar={null} currentMood="" moodIllustrationUrl="" roleForm={createEmptyRoleForm()} roleFormDirty={false} savingRole={false} onBackToList={() => undefined} onGoToChat={() => undefined} onOpenAssetsPage={() => undefined} onRoleModelChanged={() => undefined} onUpdateRoleForm={() => undefined} onResetRoleForm={() => undefined} onSaveRole={() => undefined} {...overrides}/>);
}
function renderPage(overrides: Partial<PageProps> = {}) {
    return renderToStaticMarkup(pageElement(overrides));
}
function DraftDetailPage({ onSave }: {
    onSave: (form: RoleFormState) => void;
}) {
    const [form, setForm] = useState(profileForm);
    return pageElement({
        roleForm: form,
        roleFormDirty: form !== profileForm,
        onUpdateRoleForm: setForm,
        onResetRoleForm: () => setForm(profileForm),
        onSaveRole: () => onSave(form),
    });
}
const profileForm: RoleFormState = {
    ...createEmptyRoleForm(),
    name: "Mira",
    pluginSettings: { proactive: readRoleProactiveForm({}) },
    profile: {
        character: {
            profile: "A meticulous archivist.",
            personality: "Calm and precise.",
            behavior_rules: "Keep focus.",
        },
    },
};
const role: RoleRecord = completeTestRole({
    id: "role-1", name: "Mira", description: "", system_prompt: "", runtime_config: {},
    avatar: null, avatar_abs: null, chat_background: null, chat_background_abs: null,
    illustrations: [], illustrations_abs: [], asset_categories: [], asset_category_bindings: {},
    created_at: "", updated_at: "",
});
describe("RoleDetailPage", () => {
    // A loaded roster: mounts read the enabled state without a bridge round-trip.
    beforeEach(() => setPluginEnabledSnapshot([]));
    afterEach(() => { resetPluginEnabledStateForTests(); pluginRoleSettingsRegistry.unregister("proactive"); });
    it("carries role-field and roleSettings drafts across tabs into one save, and resets both", async () => {
        function SampleCard({ values, onChange }: PluginRoleSettingsProps) {
            return <button onClick={() => onChange({ ...values, picked: true })}>{values.picked ? "已选" : "未选"}</button>;
        }
        pluginRoleSettingsRegistry.register({ pluginId: "sample", Component: SampleCard,
            read: (runtime) => ({ picked: runtime.sample_picked === true }),
            write: (runtime, values) => ({ ...runtime, sample_picked: values.picked }),
        });
        setPluginEnabledSnapshot([{ id: "sample", enabled: true, state: "ACTIVE" }]);
        let saved: RoleFormState | undefined;
        const view = await mountTestComponent(<DraftDetailPage onSave={(form) => { saved = form; }}/>, { windowGlobals: { miraDesktop: {
                    onEvent: () => () => { },
                } } });
        const button = (label: string) => {
            const found = Array.from(view.container.querySelectorAll("button")).find((item) => item.textContent === label);
            assert.ok(found, `Missing button: ${label}`);
            return found;
        };
        try {
            await act(async () => button("执行规则").click());
            const editor = view.container.querySelector<HTMLTextAreaElement>("textarea[aria-label='执行规则']");
            assert.ok(editor);
            await changeInputValue(editor, "新的执行规则");
            await act(async () => button("能力").click());
            await act(async () => button("未选").click());
            // Switching tabs keeps both drafts in the shared role form, without a confirmation.
            await act(async () => button("资料").click());
            assert.doesNotMatch(document.body.textContent ?? "", /放弃未保存的修改/);
            await act(async () => button("保存").click());
            assert.equal(saved?.systemPrompt, "新的执行规则");
            assert.deepEqual(saved?.pluginSettings.sample, { picked: true });
            await act(async () => button("重置").click());
            assert.equal(button("保存").disabled, true);
            await act(async () => button("能力").click());
            assert.ok(button("未选"));
        }
        finally {
            await view.cleanup();
            pluginRoleSettingsRegistry.unregister("sample");
            resetPluginEnabledStateForTests();
        }
    });
    it("opens on the profile tab with the setting grouped into sections", () => {
        const markup = renderPage({ roleForm: profileForm, roleFormDirty: true });
        assert.match(markup, /资料/);
        assert.match(markup, /记忆/);
        assert.doesNotMatch(markup, /知识库/);
        assert.match(markup, /能力/);
        assert.doesNotMatch(markup, /主动推送/);
        // Tabs read 资料 / 记忆 / 能力 / 账号 until the affection plugin contributes 好感度.
        assert.match(markup, /资料<\/button>.*记忆<\/button>.*能力<\/button>.*账号<\/button>/);
        assert.doesNotMatch(markup, /好感度/);
        assert.doesNotMatch(markup, /添加账号/);
        assert.doesNotMatch(markup, /渠道绑定/);
        assert.match(markup, /aria-current="page"[^>]*>.*资料/);
        assert.match(markup, /角色设定/);
        assert.match(markup, /性格/);
        assert.match(markup, /执行规则/);
        assert.doesNotMatch(markup, /data-testid="role-channel-config"/);
    });
    it("puts labeled 重置 and 保存 buttons in the header, off until the draft changes", () => {
        const clean = renderPage();
        assert.match(clean, /data-testid="save-role-button"[^>]*disabled=""[^>]*>.*保存<\/button>/);
        assert.match(clean, /data-testid="reset-role-button"[^>]*disabled=""[^>]*>.*重置<\/button>/);
        const dirty = renderPage({ roleFormDirty: true });
        assert.doesNotMatch(dirty, /data-testid="save-role-button"[^>]*disabled=""/);
        assert.doesNotMatch(dirty, /data-testid="reset-role-button"[^>]*disabled=""/);
    });
    it("saves the folded draft through the existing toolbar and resets all profile fields", async () => {
        let saved: RoleFormState | undefined;
        const view = await mountTestComponent(<DraftDetailPage onSave={(form) => { saved = form; }}/>, {windowGlobals:{miraDesktop:{onEvent:()=>()=>undefined}}});
        const button = (label: string) => {
            const found = Array.from(view.container.querySelectorAll("button")).find((item) => item.textContent === label);
            assert.ok(found, `Missing button: ${label}`);
            return found;
        };
        try {
            await act(async () => button("执行规则").click());
            const editor = view.container.querySelector<HTMLTextAreaElement>("textarea[aria-label='执行规则']");
            assert.ok(editor);
            await changeInputValue(editor, "新的执行规则");
            await act(async () => button("性格").click());
            await act(async () => button("保存").click());
            assert.ok(saved);
            assert.equal(saved.systemPrompt, "新的执行规则");
            assert.equal(saved.profile?.character?.behavior_rules, "新的执行规则");
            assert.equal(saved.profile?.character?.profile, profileForm.profile?.character?.profile);
            await act(async () => button("重置").click());
            assert.equal(button("保存").disabled, true);
            await act(async () => button("执行规则").click());
            assert.equal(view.container.querySelector<HTMLTextAreaElement>("textarea[aria-label='执行规则']")?.value, "Keep focus.");
        }
        finally {
            await view.cleanup();
        }
    });
    it("keeps save unavailable while the bridge is down, and shows 保存中 while saving", () => {
        assert.match(renderPage({ roleFormDirty: true, bridgeReady: false }), /data-testid="save-role-button"[^>]*disabled=""/);
        const saving = renderPage({ roleFormDirty: true, savingRole: true });
        assert.match(saving, /data-testid="save-role-button"[^>]*data-saving="true"[^>]*disabled=""[^>]*>.*保存中…<\/button>/);
    });
    it("saves and resets proactive edits made in its settings dialog through the shared role draft", async () => {
        pluginRoleSettingsRegistry.register({ pluginId: "proactive", ...proactiveRoleSettings });
        setPluginEnabledSnapshot([{ id: "proactive", enabled: true, state: "ACTIVE" }]);
        let saved: RoleFormState | undefined;
        const desktop: Pick<DesktopApi, "onEvent"> = {
            onEvent: () => () => undefined,
        };
        const view = await mountTestComponent(<DraftDetailPage onSave={(form) => { saved = form; }}/>, {
            windowGlobals: { miraDesktop: desktop },
        });
        // The dialog renders in a body portal, so look up its controls document-wide.
        const button = (label: string) => {
            const found = Array.from(document.querySelectorAll("button")).find((item) => item.textContent === label || item.getAttribute("aria-label") === label);
            assert.ok(found, `Missing button: ${label}`);
            return found;
        };
        const field = (label: string) => Array.from(document.querySelectorAll("label")).find((item) => item.textContent === label)?.querySelector("input");
        const openDialog = async () => {
            await act(async () => button("主动推送设置").click());
            assert.ok(document.querySelector('[role="dialog"] [data-testid="role-proactive-config"]'));
        };
        const closeDialog = async () => {
            await act(async () => button("关闭").click());
            await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
            // Once opened, the dialog stays mounted but hidden.
            assert.equal(document.querySelector<HTMLElement>('[role="dialog"]')?.hidden, true);
        };
        try {
            await act(async () => button("能力").click());
            assert.equal(view.container.querySelector('[data-testid="role-proactive-config"]'), null, "no standalone 主动推送 section");
            assert.equal(view.container.querySelector('[role="alert"]'), null);
            // Opening and closing over a stored config writes nothing to the draft.
            await openDialog();
            assert.equal(button("保存").disabled, true);
            await closeDialog();
            assert.equal(button("保存").disabled, true);
            const toggle = view.container.querySelector<HTMLButtonElement>('[role="switch"][aria-label="主动推送"]');
            assert.ok(toggle);
            await act(async () => toggle.click());
            await openDialog();
            await chooseSelectOption("推送策略", "低打扰");
            await act(async () => button("执行参数").click());
            const steps = field("每次推送最大步数");
            assert.ok(steps);
            await changeInputValue(steps, "48");
            assert.equal(document.querySelector('[role="switch"][aria-label="空闲活动"]'), null);
            const driftSteps = field("空闲活动最大步数");
            const driftInterval = field("空闲活动最小间隔（小时）");
            assert.ok(driftSteps);
            assert.ok(driftInterval);
            await changeInputValue(driftSteps, "9");
            await changeInputValue(driftInterval, "5");
            await closeDialog();
            await act(async () => button("资料").click());
            await act(async () => button("保存").click());
            assert.deepEqual(saved, { ...profileForm, pluginSettings: { proactive: { ...profileForm.pluginSettings.proactive, proactiveEnabled: true, proactiveProfile: "quiet", proactiveAgentMaxSteps: 48, proactiveDriftMaxSteps: 9, proactiveDriftMinIntervalHours: 5 } } });
            await act(async () => button("能力").click());
            assert.equal(view.container.querySelector('[aria-label="主动推送"]')?.getAttribute("aria-checked"), "true");
            await openDialog();
            assert.equal(document.querySelector('[aria-label="推送策略"]')?.textContent, "低打扰");
            assert.equal(button("执行参数").getAttribute("aria-expanded"), "false");
            await act(async () => button("执行参数").click());
            assert.equal(field("每次推送最大步数")?.value, "48");
            await closeDialog();
            await act(async () => button("重置").click());
            assert.equal(button("保存").disabled, true);
            assert.equal(view.container.querySelector('[aria-label="主动推送"]')?.getAttribute("aria-checked"), "false");
            await openDialog();
            assert.equal(document.querySelector('[aria-label="推送策略"]')?.textContent, "日常");
            // The dialog stayed mounted on this role, so 执行参数 is still unfolded and shows the reset values.
            assert.equal(button("执行参数").getAttribute("aria-expanded"), "true");
            assert.equal(field("空闲活动最大步数")?.value, String(profileForm.pluginSettings.proactive.proactiveDriftMaxSteps));
            assert.equal(field("空闲活动最小间隔（小时）")?.value, String(profileForm.pluginSettings.proactive.proactiveDriftMinIntervalHours));
            await closeDialog();
        }
        finally {
            await view.cleanup();
            resetPluginEnabledStateForTests();
        }
    });
    it("offers 去聊天 for a loaded role while the bridge is up", () => {
        assert.match(renderPage({ activeRole: role }), /data-testid="role-detail-go-to-chat"[^>]*>.*去聊天/);
        assert.doesNotMatch(renderPage({ activeRole: role }), /data-testid="role-detail-go-to-chat"[^>]*disabled/);
        assert.match(renderPage({ activeRole: role, bridgeReady: false }), /data-testid="role-detail-go-to-chat"[^>]*disabled=""/);
        assert.match(renderPage(), /data-testid="role-detail-go-to-chat"[^>]*disabled=""/);
    });
    it("opens the 好感度 tab without the draft's 重置 / 保存", async () => {
        function Meter() {
            return <div data-testid="role-affection-meter"/>;
        }
        affectionUiRegistry.registerRole({ pluginId: "affection", Component: Meter });
        setPluginEnabledSnapshot([{ id: "affection", enabled: true, state: "ACTIVE" }]);
        const view = await mountTestComponent(pageElement({ activeRole: role }), { windowGlobals: { miraDesktop: {
                    onEvent: () => () => { },
                    invoke: async ({ method }: {
                        method: string;
                    }) => ({
                        id: "test", type: "response", method, error: null,
                        payload: { generation: "g", slots: [], registrations: [] },
                    }),
                } } });
        try {
            const tab = Array.from(document.querySelectorAll("button")).find((item) => item.textContent === "好感度");
            assert.ok(tab);
            await act(async () => tab.click());
            assert.ok(view.container.querySelector('[data-testid="role-affection-meter"]'));
            assert.equal(view.container.querySelector('[data-testid="save-role-button"]'), null);
            assert.equal(view.container.querySelector('[data-testid="reset-role-button"]'), null);
        }
        finally {
            await view.cleanup();
            affectionUiRegistry.unregister("affection");
            resetPluginEnabledStateForTests();
        }
    });
    it("shows the current mood and a visible 更换形象 action in the character header", () => {
        const markup = renderPage({ activeRole: role, currentMood: "平静" });
        assert.match(markup, /data-testid="role-detail-mood"[^>]*>.*平静/);
        assert.match(markup, /data-testid="open-role-assets-button"[^>]*>.*更换形象<\/button>/);
    });
    it("draws the mood portrait behind the header when there is one", () => {
        assert.match(renderPage({ moodIllustrationUrl: "asset://smile.png" }), /data-has-portrait="true"/);
        assert.match(renderPage(), /data-has-portrait="false"/);
    });
    it("shows the role's models on the profile tab for a loaded role", () => {
        assert.match(renderPage({ activeRole: role }), /data-testid="role-model-section"/);
        assert.match(renderPage({ activeRole: role }), /聊天模型/);
    });
});
