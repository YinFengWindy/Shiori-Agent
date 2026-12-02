import assert from "node:assert/strict";
import { test } from "node:test";
import { redactDiagnosticPayload } from "./diagnosticRedaction.js";

test("nested credential replacements and echoes cannot reach serialized diagnostics", () => {
  const replacement = "synthetic-private-value";
  const reason: Record<string, unknown> = { patch: { models: { create: [{ id: "draft", credential: { action: "replace", value: replacement } }] } },
    message: `validation failed for ${replacement}`, apiKey: "second-secret" };
  reason.loop = reason;
  const input = { kind: "unhandledrejection", details: { reason }, error: new Error(`request failed: ${replacement}`), ordinary: "keep" };
  const safe = redactDiagnosticPayload(input), serialized = JSON.stringify(safe);
  assert.equal(serialized.includes(replacement), false);
  assert.equal(serialized.includes("second-secret"), false);
  assert.match(serialized, /\[redacted\]/);
  assert.match(serialized, /\[circular\]/);
  assert.equal(safe.ordinary, "keep");
  assert.equal(reason.message, `validation failed for ${replacement}`, "redaction must not mutate the in-memory pending attempt");
});
