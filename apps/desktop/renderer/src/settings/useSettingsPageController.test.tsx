import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { SaveSettingsResult, SettingsFormData, SettingsSaveOptions } from "../../../src/bridge/shared";
import { SettingsPage } from "./SettingsPage";
import { useSettingsPageController, type SettingsPageController } from "./useSettingsPageController";
import { createSettingsDraft } from "./testFixtures";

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
