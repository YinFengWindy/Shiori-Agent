import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountSettingsComponent } from "./settingsComponentTestHarness";
import { useModelConnectionTest } from "./useModelConnectionTest";
import { createModelRegistration } from "./modelRegistration";

test("probe results belong to the exact current draft and cannot survive disconnect or A to B to A edits", async () => {
  const first = { ...createModelRegistration(), model: "a", credentialEdit: { action: "replace" as const, value: "only-in-memory" } };
  let probe!: ReturnType<typeof useModelConnectionTest>;
  function Harness({ model }: { model: typeof first }) { probe = useModelConnectionTest(model); return null; }
  const view = await mountSettingsComponent(<Harness model={first} />);
  try {
    let slow!: Promise<void>;
    await act(() => { slow = probe.run(); });
    const original = await view.next("models.test");
    await view.render(<Harness model={{ ...first, model: "b" }} />);
    await view.render(<Harness model={first} />);
    let fresh!: Promise<void>;
    await act(() => { fresh = probe.run(); });
    const current = await view.next("models.test");
    await act(async () => { current.ok({ ok: true, latency_ms: 12 }); await fresh; });
    await act(async () => { original.ok({ ok: false, code: "credentials", message: "old failure", detail: "" }); await slow; });
    assert.deepEqual(probe.view, { status: "success", latencyMs: 12 });
    let obsolete!: Promise<void>;
    await act(() => { obsolete = probe.run(); });
    const disconnected = await view.next("models.test");
    await act(() => view.services.sessions.disconnect());
    await act(async () => { disconnected.ok({ ok: true, latency_ms: 99 }); await obsolete; });
    assert.equal(probe.view.status, "idle");
    assert.equal(view.pending.some(request => request.method === "settings.apply"), false);
  } finally { await view.cleanup(); }
});
