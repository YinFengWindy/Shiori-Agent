import React from "react";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { act } from "react";
import { mountWithClientNavigation } from "../shared/testing/clientNavigation";
import { ClientApplicationProvider } from "../../../../client/src/application/ClientApplication";
import { SettingsControllerProvider } from "../../../../client/src/settings/SettingsContext";
import { useSettingsPageController } from "../../../../client/src/settings/useSettingsPageController";
import { settingsDraft } from "../../../../client/src/settings/settingsDraft";
import { testSettings } from "../../../../client/src/settings/settingsTestHarness";
import { roleHarness } from "../../../../client/src/roles/roleTestHarness";
import { SettingsSectionContent } from "./SettingsSectionContent";

async function mountSection(sectionId: string, subsectionId: string) {
  const h = roleHarness(), snapshot = testSettings();
  snapshot.models = [{ id: "registry", provider: "openai", model: "gpt-agent", base_url: "https://agent.example", effort: "high",
    model_context_window: 1000, model_auto_compact_token_limit: null, credential: { kind: "literal", configured: true, available: true } }];
  function Harness() {
    const controller = useSettingsPageController({ services: h.services, lifetime: "test", ready: true, activate: true });
    return <ClientApplicationProvider services={h.services}><SettingsControllerProvider controller={controller}>
      {controller.draft ? <SettingsSectionContent sectionId={sectionId} subsectionId={subsectionId} draft={controller.draft} updateDraft={controller.updateDraft} /> : null}
    </SettingsControllerProvider></ClientApplicationProvider>;
  }
  const view = await mountWithClientNavigation(<Harness />);
  const read = await h.next("settings.read");
  await act(() => read.ok(snapshot));
  return view;
}

describe("SettingsSectionContent", () => {
  it("routes every settings domain to its shared editor", async () => {
    for (const [sectionId, subsectionId, expected] of [["models", "catalog", "gpt-agent"], ["advanced", "general", "max_tokens"]]) {
      const view = await mountSection(sectionId, subsectionId);
      try { assert.match(view.container.innerHTML, new RegExp(expected)); }
      finally { await view.cleanup(); }
    }
  });
  it("shows safe model previews without mounting credential detail inputs", async () => {
    const view = await mountSection("models", "catalog");
    try {
      assert.match(view.container.innerHTML, />gpt-agent</);
      assert.match(view.container.innerHTML, /agent\.example</);
      assert.doesNotMatch(view.container.innerHTML, /value="gpt-agent"/);
      assert.equal(view.container.querySelector('input[type="password"]'), null);
    } finally { await view.cleanup(); }
  });
  for (const sectionId of ["does-not-exist", "about"]) {
    it(`rejects an editor route for ${sectionId}`, () => {
      assert.throws(() => renderToStaticMarkup(<SettingsSectionContent sectionId={sectionId} subsectionId="whatever"
        draft={settingsDraft(testSettings())} updateDraft={() => {}} />), new RegExp(sectionId));
    });
  }
});
