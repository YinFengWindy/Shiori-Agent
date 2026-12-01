/// <reference types="node" />
import assert from "node:assert/strict";
import { test } from "node:test";
import { BridgeError, errorMessage } from "@yinfengwindy/shiori-sdk";
import { ClientApiError, createClientApi, isUncertainClientError } from "./clientApi";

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
