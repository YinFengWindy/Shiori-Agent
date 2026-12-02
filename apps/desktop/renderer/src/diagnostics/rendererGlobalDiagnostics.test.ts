import assert from "node:assert/strict";
import { test } from "node:test";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { registerRendererGlobalDiagnostics } from "./rendererGlobalDiagnostics";

test("global errors remove nested replacement credentials before crossing renderer diagnostic IPC", async () => {
  const view = await mountTestComponent(null);
  const sent: unknown[] = [];
  Object.defineProperty(window, "miraDesktop", { configurable: true, value: { reportRendererDiagnostic: (value: unknown) => sent.push(value) } });
  const secret = "synthetic-replacement";
  const reason = Object.assign(new Error(`failed with ${secret}`), { details: { input: { credential: { action: "replace", value: secret } } } });
  try {
    registerRendererGlobalDiagnostics();
    const rejection = new window.Event("unhandledrejection");
    Object.defineProperty(rejection, "reason", { value: reason });
    window.dispatchEvent(rejection);
    window.dispatchEvent(new window.ErrorEvent("error", { message: reason.message, error: reason }));
    assert.equal(sent.length, 2);
    assert.equal(JSON.stringify(sent).includes(secret), false);
    assert.match(JSON.stringify(sent), /\[redacted\]/);
    assert.equal(reason.details.input.credential.value, secret, "the live draft/attempt is not mutated");
  } finally { await view.cleanup(); }
});
