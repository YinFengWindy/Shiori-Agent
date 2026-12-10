import assert from "node:assert/strict";
import { test } from "node:test";
import { act } from "react";
import {
  changeInputValue,
  createFakeHostServices,
  createFakePluginClient,
  mountTestComponent,
} from "@yinfengwindy/shiori-sdk/testing";
import novelAi from "./index";

// Mount the contribution used by 设置 › 插件 › novelai, not a separately imported form.
async function openSettings(fake: ReturnType<typeof createFakeHostServices>) {
  assert.ok(novelAi.settingsSection?.kind === "component", "the studio's 去设置 destination must exist");
  const Component = novelAi.settingsSection.component;
  return mountTestComponent(<Component client={createFakePluginClient()} host={fake.host}
    subsectionId={novelAi.pluginId} onSelectSubsection={() => {}} />);
}

test("the registered editor masks the stored reference and toggles visibility without changing or saving the edit", async () => {
  const stored = { token: "${NOVELAI_TEST_TOKEN}", max_steps: 18 };
  const fake = createFakeHostServices({ config: stored });
  const view = await openSettings(fake);
  try {
    const input = view.container.querySelector("input");
    const toggle = view.container.querySelector("button");
    assert.ok(input && toggle);
    assert.equal(input.type, "password");
    assert.equal(input.value, stored.token);
    await act(async () => toggle.click());
    assert.equal(input.type, "text");
    assert.equal(input.value, stored.token);
    input.focus();
    await changeInputValue(input, "fixture-replacement");
    await act(async () => { toggle.focus(); toggle.click(); });
    assert.equal(input.type, "password");
    assert.equal(input.value, "fixture-replacement");
    assert.deepEqual(fake.config(), stored);
    await act(async () => toggle.blur());
    assert.deepEqual(fake.config(), { ...stored, token: "fixture-replacement" });
    input.focus();
    await changeInputValue(input, "");
    await act(async () => input.blur());
    assert.deepEqual(fake.config(), { ...stored, token: "" });
  } finally { await view.cleanup(); }
});

test("the first token survives a failed save and retry without overwriting other config edits", async () => {
  let fail = true;
  const fake = createFakeHostServices({
    saveConfig: async (patch, current) => {
      if (fail) throw new Error("配置文件只读");
      return { ...current, ...patch };
    },
  });
  const view = await openSettings(fake);
  try {
    const input = view.container.querySelector("input");
    assert.ok(input);
    assert.equal(input.value, "");
    input.focus();
    await changeInputValue(input, "fixture-first");
    await act(async () => input.blur());
    assert.match(view.container.querySelector('[role="alert"]')?.textContent ?? "", /配置文件只读/);
    assert.deepEqual(fake.config(), {});
    fail = false;
    await fake.host.config.save({ max_steps: 21 });
    const retry = Array.from(view.container.querySelectorAll("button")).find((button) => button.textContent === "重试");
    assert.ok(retry);
    await act(async () => retry.click());
    assert.deepEqual(fake.config(), { token: "fixture-first", max_steps: 21 });
    assert.equal(view.container.querySelector('[role="alert"]'), null);
  } finally { await view.cleanup(); }
});

test("leaving with focus still in the token field saves the latest draft exactly once", async () => {
  const fake = createFakeHostServices({ config: { token: "fixture-old", max_steps: 21 } });
  const view = await openSettings(fake);
  try {
    const input = view.container.querySelector("input");
    assert.ok(input);
    input.focus();
    await changeInputValue(input, "");
    await changeInputValue(input, "fixture-new");
    assert.equal(document.activeElement, input);
    // A navigation shortcut replaces the page without moving focus out of the editor first.
    await view.render(null);
    assert.deepEqual(fake.config(), { token: "fixture-new", max_steps: 21 });
    assert.equal(fake.calls.filter((call) => call.service === "config.save").length, 1);
  } finally { await view.cleanup(); }
});
