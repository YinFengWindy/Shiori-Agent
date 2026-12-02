import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { deferred, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { DesktopApi, SaveSettingsResult, SettingsFormData, SettingsSaveOptions, SettingsSnapshot } from "../../../src/bridge/shared";
import { SettingsPage } from "./SettingsPage";
import { useSettingsPageController, type SettingsPageController } from "./useSettingsPageController";
import { createSettingsDraft } from "./testFixtures";
import { registerOnboardingModel } from "../onboarding/onboardingData";

test("clean settings re-entry sees a model registered by onboarding and saves against its new generation", async () => {
  let controller!: SettingsPageController;
  let formData = createSettingsDraft(), generation = 1, reads = 0;
  const api: Pick<DesktopApi, "readSettings" | "saveSettings"> = {
    readSettings: async () => { reads++; return { configPath: "config.toml", generation, formData: structuredClone(formData) }; },
    saveSettings: async (next, options) => {
      assert.equal(options?.expectedGeneration, generation);
      formData = structuredClone(next);
      return { ok: true, generation: ++generation };
    },
  };
  function Root({ visible }: { visible: boolean }) {
    controller = useSettingsPageController({ activate: visible, bridgeReady: true });
    return <div>{visible ? controller.draft?.models.registrations.map(item => item.model).join(",") : "onboarding"}</div>;
  }
  const view = await mountTestComponent(<Root visible={false} />, { windowGlobals: { miraDesktop: api } });
  try {
    assert.equal(reads, 0);
    await view.render(<Root visible />);
    assert.equal(controller.draft?.models.registrations.length, 0);
    await view.render(<Root visible={false} />);
    await act(async () => { await registerOnboardingModel(api, {
      id: crypto.randomUUID(), provider: "openai", baseUrl: "https://example.invalid/v1", apiKey: "", model: "onboarding-model",
      effort: "none", modelContextWindow: 8192, modelAutoCompactTokenLimit: null,
    }); });
    await view.render(<Root visible />);
    assert.equal(view.container.textContent, "onboarding-model");
    const enteredReads = reads;
    await view.render(<Root visible />);
    assert.equal(reads, enteredReads);
    await act(async () => controller.updateDraft(draft => { draft.advanced.summaryTokenLimit = 2048; return draft; }));
    assert.equal(formData.advanced.summaryTokenLimit, 2048);
    assert.equal(formData.models.registrations[0]?.model, "onboarding-model");
    assert.equal(generation, 3);
    assert.equal(controller.savePhase, "idle");
  } finally { await view.cleanup(); }
});

test("a re-entry read cannot overwrite edits or the baseline after a later save has already completed", async () => {
  let controller!: SettingsPageController;
  let formData = createSettingsDraft(), generation = 1, reads = 0;
  const refresh = deferred<SettingsSnapshot>();
  const oldSnapshot = { configPath: "config.toml", generation, formData: structuredClone(formData) };
  const writes: SettingsSaveOptions[] = [];
  const api: Pick<DesktopApi, "readSettings" | "saveSettings"> = {
    readSettings: async () => {
      if (++reads === 2) return refresh.promise;
      return { configPath: "config.toml", generation, formData: structuredClone(formData) };
    },
    saveSettings: async (next, options) => {
      assert.ok(options);
      assert.equal(options.expectedGeneration, generation);
      writes.push(options);
      formData = structuredClone(next);
      return { ok: true, generation: ++generation };
    },
  };
  function Root({ visible }: { visible: boolean }) {
    controller = useSettingsPageController({ activate: visible, bridgeReady: true });
    return <div>{visible ? controller.draft?.advanced.summaryTokenLimit : "chat"}</div>;
  }
  const view = await mountTestComponent(<Root visible />, { windowGlobals: { miraDesktop: api } });
  try {
    await view.render(<Root visible={false} />);
    await view.render(<Root visible />);
    assert.equal(reads, 2);
    await act(async () => controller.updateDraft(draft => { draft.advanced.summaryTokenLimit = 2048; return draft; }));
    assert.equal(controller.savePhase, "idle");
    assert.equal(writes.length, 1);
    await act(async () => refresh.resolve(oldSnapshot));
    assert.equal(controller.draft?.advanced.summaryTokenLimit, 2048);
    assert.equal(controller.savePhase, "idle");
    await act(async () => controller.updateDraft(draft => { draft.advanced.summaryTokenLimit = 4096; return draft; }));
    assert.equal(controller.draft?.advanced.summaryTokenLimit, 4096);
    assert.equal(writes.length, 2);
    assert.equal(writes[1].expectedGeneration, 2);
    assert.notEqual(writes[1].operationId, writes[0].operationId);
    assert.equal(controller.savePhase, "idle");
  } finally { await view.cleanup(); }
});

// Protects accepted saves and their retry identity when the settings view unmounts.
for (const code of ["bridge_timeout", "runtime_generation_conflict"]) {
  test(`settings retains a late ${code} result and draft across navigation without replaying the save`, async () => {
    let controller!: SettingsPageController;
    let reads = 0;
    let release!: (result: SaveSettingsResult) => void;
    let persisted = createSettingsDraft();
    const writes: Array<{ draft: SettingsFormData; options?: SettingsSaveOptions }> = [];
    function Root({ visible, ready }: { visible: boolean; ready: boolean }) {
      controller = useSettingsPageController({ activate: visible, bridgeReady: ready });
      return visible ? <SettingsPage controller={controller} section="models" isSectionVisible={() => false}
        isPluginEnabled={() => false} activeSubsections={{}} onChangeSubsection={() => {}} /> : <div>chat</div>;
    }
    const view = await mountTestComponent(<Root visible={false} ready={false} />, { windowGlobals: { miraDesktop: {
      readSettings: async () => { reads++; return { configPath: "config.toml", generation: 4, formData: persisted }; },
      saveSettings: async (draft: SettingsFormData, options?: SettingsSaveOptions) => {
        writes.push({ draft, options });
        if (writes.length === 1) return new Promise<SaveSettingsResult>(resolve => { release = resolve; });
        persisted = draft;
        return { ok: true, generation: 5 };
      },
    } } });
    try {
      await view.render(<Root visible ready={false} />);
      assert.equal(reads, 0);
      await view.render(<Root visible ready />);
      assert.equal(reads, 1);
      await act(async () => controller.updateDraft(draft => { draft.advanced.summaryTokenLimit = 2048; return draft; }));
      assert.equal(writes.length, 1);
      await view.render(<Root visible={false} ready />);
      await act(async () => release({ ok: false, error: { code, message: "save did not confirm" } }));
      await view.render(<Root visible ready />);
      assert.equal(controller.draft?.advanced.summaryTokenLimit, 2048);
      assert.equal(controller.savePhase, code === "bridge_timeout" ? "unknown" : "error");
      assert.equal(reads, 1);
      assert.equal(writes.length, 1);
      await act(async () => controller.retrySave());
      assert.equal(writes.length, 2);
      assert.deepEqual(writes[1], writes[0]);
      assert.equal(controller.savePhase, "idle");
    } finally { await view.cleanup(); }
  });
}
