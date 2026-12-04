import assert from "node:assert/strict";
import { test } from "node:test";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { registerRendererGlobalDiagnostics } from "./rendererGlobalDiagnostics";

test("global errors remove nested replacement credentials before crossing renderer diagnostic IPC", async () => {
  const view = await mountTestComponent(null);
  const sent: unknown[] = [];
  Object.defineProperty(window, "miraDesktop", { configurable: true, value: { reportRendererDiagnostic: (value: unknown) => sent.push(value) } });
  const secret = "synthetic-replacement";
  const protectedSecret = "synthetic-schema-replacement", atomicSecret = "synthetic-schema-atomic";
  const unknownSchemaSecret = "synthetic-unknown-schema-secret";
  const reason = Object.assign(new Error(`failed with ${secret}, ${protectedSecret}, ${atomicSecret}, pin 1 false`), { details: { input: {
    credential: { action: "replace", value: secret },
    request: { method: "plugin.config.patch", payload: { candidate_ref: "candidate", schema_revision: "schema", changes: [
      { kind: "set", path: ["newField"], value: unknownSchemaSecret },
    ] } },
    changes: [
      { kind: "protected", path: ["endpoint"], edit: { action: "replace", value: protectedSecret } },
      { kind: "protected", path: ["pin"], edit: { action: "replace", value: 1 } },
      { kind: "set", path: ["rows"], value: [], protected_decisions: [
        { relative_path: [0, "auth"], edit: { action: "replace", value: atomicSecret } },
      ] },
    ],
  } } });
  try {
    registerRendererGlobalDiagnostics();
    const rejection = new window.Event("unhandledrejection");
    Object.defineProperty(rejection, "reason", { value: reason });
    window.dispatchEvent(rejection);
    window.dispatchEvent(new window.ErrorEvent("error", { message: reason.message, error: reason }));
    assert.equal(sent.length, 2);
    assert.equal(JSON.stringify(sent).includes(secret), false);
    assert.equal(JSON.stringify(sent).includes(protectedSecret), false);
    assert.equal(JSON.stringify(sent).includes(atomicSecret), false);
    assert.equal(JSON.stringify(sent).includes(unknownSchemaSecret), false);
    assert.equal(JSON.stringify(sent).includes("pin 1 false"), false);
    assert.match(JSON.stringify(sent), /\[redacted\]/);
    assert.equal(reason.details.input.credential.value, secret, "the live draft/attempt is not mutated");
  } finally { await view.cleanup(); }
});
