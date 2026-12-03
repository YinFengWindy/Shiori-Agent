import type { ClientSettingsSnapshot } from "../api/responses.generated";
import { roleHarness } from "../roles/roleTestHarness";
import { createSettingsController } from "./settingsController";
/** Safe backend fixture; deliberately non-default values expose accidental default overwrites. */
export function testSettings(): ClientSettingsSnapshot {
  return { epoch: "epoch", generation: 1, models: [], streaming_enabled: true, advanced: {
    max_tokens: 1000, max_iterations: 0, search_enabled: true, spawn_enabled: false, memory_window: 0,
    summary_token_limit: 3000, compaction_retained_turns: 3, trigger_ratio: 0.8, target_ratio: 0.5,
    safety_margin_tokens: 100, dev_mode: true,
  } };
}
/** Real decoded API, session resources and settings owner with controlled transport replies. */
export async function settingsHarness(snapshot = testSettings()) {
  const harness = roleHarness();
  await harness.services.sessions.identify();
  const controller = createSettingsController(harness.services);
  controller.connect(true);
  const loading = controller.load(), read = await harness.next("settings.read");
  read.ok(snapshot);
  await loading;
  return { ...harness, controller, snapshot };
}
