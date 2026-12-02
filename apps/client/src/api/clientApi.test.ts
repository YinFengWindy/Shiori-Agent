/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { BridgeError, errorMessage } from "@yinfengwindy/shiori-sdk";
import { ClientApiError, createClientApi, decodeClientEvent, isUncertainClientError } from "./clientApi";

test("malformed acknowledgements cannot turn an unconfirmed write into success or rejection", async () => {
  const response = { id: "request", type: "response", method: "chat.send", payload: { status: "accepted" }, error: null };
  for (const malformed of [
    { ...response, error: undefined },
    { ...response, payload: [] },
    { ...response, method: "chat.operation" },
    { ...response, error: { code: "forbidden" } },
  ]) {
    const api = createClientApi(async () => malformed);
    await assert.rejects(api.request("chat.send", { role_id: "joye", content: "hello" }), error => {
      assert.ok(error instanceof ClientApiError);
      assert.equal(error.code, "invalid_response");
      assert.equal(isUncertainClientError(error), true);
      return true;
    });
  }
});

test("server failures retain diagnostics and cannot prove a write was rejected by error code alone", async () => {
  const details = { detail: "session read denied token=private-value", role_id: "joye" };
  for (const code of ["invalid_request", "chat_busy", "unauthorized", "forbidden", "internal_error"]) {
    const api = createClientApi(async method => ({ id: "request", type: "response", method, payload: {},
      error: { code, message: "请求失败", details } }));
    await assert.rejects(api.request("chat.send", { role_id: "joye", content: "hello" }), error => {
      assert.ok(error instanceof ClientApiError);
      assert.deepEqual(error.details, details);
      assert.ok(error instanceof BridgeError, "SDK consumers keep the established error identity");
      assert.equal(isUncertainClientError(error), true);
      const diagnostic = errorMessage(error, { includeDetail: true });
      assert.match(diagnostic, /session read denied/);
      assert.doesNotMatch(diagnostic, /private-value/);
      return true;
    });
  }
});

test("explicit pre-execution rejection evidence permits rollback without losing SDK diagnostics", async () => {
  const details = { request_outcome: "rejected", detail: "upload expired token=private-value" };
  const api = createClientApi(async method => ({ id: "request", type: "response", method, payload: {},
    error: { code: "invalid_request", message: "附件已失效", details } }));
  await assert.rejects(api.request("chat.send", { role_id: "joye", media: ["expired-upload"] }), error => {
    assert.ok(error instanceof BridgeError);
    assert.equal(isUncertainClientError(error), false);
    assert.deepEqual(error.details, details);
    assert.match(errorMessage(error, { includeDetail: true }), /upload expired/);
    assert.doesNotMatch(errorMessage(error, { includeDetail: true }), /private-value/);
    return true;
  });
});

test("a lost transport acknowledgement keeps the original failure and an unknown write outcome", async () => {
  const lost = new Error("socket closed after commit");
  const api = createClientApi(async () => { throw lost; });
  await assert.rejects(api.request("chat.send", { role_id: "joye", content: "hello" }), error => {
    assert.equal(error, lost);
    assert.equal(isUncertainClientError(error), true);
    return true;
  });
});

test("shared response decoding retains thinking, tool arguments, metrics and media and rejects malformed nested protocol fields", async () => {
  const session = { key: "role:joye", created_at: "", updated_at: "", last_consolidated: 0, metadata: { role_id: "joye", current_mood: "happy" }, revision: 1 };
  const message = { id: "u1", seq: 1, role: "user", content: "hello", reasoning_content: "reason", media: ["resource"],
    media_items: [{ index: 0, id: "resource-id", version: "1", availability: "available", size_bytes: 10, source_id: null, url: "resource", mime_type: "image/png", name: "image.png", kind: "image" }],
    metadata: { turn_id: "turn", turn_metrics: { total_tokens: 10, thinking_duration_ms: 2300 } },
    tool_chain: [{ text: "visible", reasoning_content: "tool reason", calls: [{ call_id: "call", name: "search", status: "success",
      arguments: { query: "before" }, final_arguments: { query: "after" }, result: "found" }] }] };
  const payload = { session, message, turn_id: "turn", events: [] };
  const api = createClientApi(async method => ({ id: "request", type: "response", method, payload, error: null }));
  const result = await api.request("chat.retry", { role_id: "joye", user_message_id: "u1", turn_id: "turn" });
  assert.deepEqual(result, payload);
  assert.equal(result.message.tool_chain?.[0]?.calls[0]?.final_arguments.query, "after");
  assert.equal(result.message.metadata?.turn_metrics?.thinking_duration_ms, 2300);
  for (const invalid of [
    { ...message, metadata: { turn_metrics: { thinking_duration_ms: "2300" } } },
    { ...message, tool_chain: [{ ...message.tool_chain[0], calls: [{ ...message.tool_chain[0]!.calls[0], final_arguments: [] }] }] },
    { ...message, media_items: [{ ...message.media_items[0], index: "0" }] },
  ]) {
    const invalidApi = createClientApi(async method => ({ id: "request", type: "response", method, payload: { ...payload, message: invalid }, error: null }));
    await assert.rejects(invalidApi.request("chat.retry", { role_id: "joye", user_message_id: "u1", turn_id: "turn" }),
      error => error instanceof ClientApiError && error.code === "invalid_response" && isUncertainClientError(error));
  }
});

test("private events are ignored while registered events require a valid complete body and cursor", () => {
  assert.equal(decodeClientEvent({ method: "plugins.changed", payload: {} }), null);
  const event = { method: "chat.delta", connection_id: "connection", epoch: "epoch", watermark: 1,
    payload: { session_key: "role:joye", turn_id: "turn", content_delta: "visible", thinking_delta: "reason" } };
  assert.deepEqual(decodeClientEvent(event), event);
  assert.throws(() => decodeClientEvent({ ...event, watermark: 1.2 }), ClientApiError);
  assert.throws(() => decodeClientEvent({ ...event, payload: { ...event.payload, thinking_delta: 123 } }), ClientApiError);
});
