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

test("protected schema edits and atomic decisions redact values and echoes while preserving ordinary values", () => {
  const replacement = "synthetic-opaque-leaf", decision = "synthetic-atomic-leaf";
  const changes = [
    { kind: "protected", path: ["connection"], edit: { action: "replace", value: { action: replacement, count: 123 } } },
    { kind: "set", path: ["rows"], value: [{ label: "ordinary" }], protected_decisions: [
      { relative_path: [0, "credential"], edit: { action: "replace", value: [decision] } },
      { relative_path: [1, "credential"], edit: { action: "keep" } },
    ] },
    { kind: "set", path: ["timeout"], value: 30 },
  ];
  const payload = { request: { changes }, error: new Error(`${replacement}: ${decision}`), ordinary: { edit: { action: "replace", value: "visible" } } };
  const safe = redactDiagnosticPayload(payload), serialized = JSON.stringify(safe);
  assert.equal(serialized.includes(replacement), false);
  assert.equal(serialized.includes(decision), false);
  assert.equal(serialized.includes('"count":123'), false);
  assert.match(serialized, /"path":\["timeout"\],"value":30/);
  assert.match(serialized, /"value":"visible"/);
  assert.match(serialized, /"relative_path":\[1,"credential"\],"edit":\{"action":"keep"\}/);
  assert.equal(changes[0].edit?.value.action, replacement, "redaction preserves the actual protected draft");
});

test("records with protected replacements omit raw error text without replacing ordinary scalar text", () => {
  const payload = {
    changes: [
      { kind: "protected", path: ["pin"], edit: { action: "replace", value: 1 } },
      { kind: "set", path: ["rows"], value: [], protected_decisions: [
        { relative_path: [0], edit: { action: "replace", value: false } },
      ] },
    ],
    message: "validation rejected pin 1 and flag false",
    error: Object.assign(new Error("raw value 1 false"), { code: "invalid_config" }),
    reason: "raw value 1 false",
    context: "attempt 1 at 10:01; ordinary false flag",
  };
  const safe = redactDiagnosticPayload(payload);
  assert.equal(safe.message, "[redacted]");
  assert.equal(safe.reason, "[redacted]");
  assert.deepEqual(safe.error, { name: "Error", code: "invalid_config", message: "[redacted]", stack: "[redacted]", cause: undefined });
  assert.equal(safe.context, payload.context);
  assert.equal(payload.changes[0].edit?.value, 1);
});

test("a rejected formal advanced plugin edit cannot log an unclassified write-only value or its error echo", () => {
  const secret = "synthetic-new-write-only-input";
  const request = { method: "plugin.config.patch", payload: { candidate_ref: "candidate", schema_revision: "schema", changes: [
    { kind: "set", path: ["newField"], value: { auth: secret, pin: 21 } },
  ] } };
  const payload = { request, error: Object.assign(new Error(`validation rejected ${secret} pin 21`), { code: "invalid_config" }),
    unrelated: { value: "visible", count: 21 } };
  const safe = redactDiagnosticPayload(payload), serialized = JSON.stringify(safe);
  assert.equal(serialized.includes(secret), false);
  assert.equal(serialized.includes('"pin":21'), false);
  assert.match(serialized, /"value":"\[redacted\]"/);
  assert.deepEqual(safe.unrelated, payload.unrelated);
  assert.equal(request.payload.changes[0].value.auth, secret);
});
