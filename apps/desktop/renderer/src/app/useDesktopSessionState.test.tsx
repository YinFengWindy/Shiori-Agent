import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { act } from "react";
import type React from "react";
import type { SessionPayload } from "@yinfengwindy/shiori-sdk";
import { deferred, mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import type { BridgeResponse, DesktopApi } from "../../../src/bridge/shared";
import { createFeedbackRecorder } from "../shared/testing/feedbackRecorder";
import { findRetryableChatErrorKey } from "../chat/chatFailedTurn";
import type { DesktopSessionStateArgs } from "./desktopSessionTypes";
import { useDesktopSessionState } from "./useDesktopSessionState";
import { mergeSessionSummaryAndMessage } from "./sessionMessagePagination";
import { OperationJournal } from "../../../../client/src/session/operationJournal";

function session(roleId = "mira"): SessionPayload {
  return {
    key: `role:${roleId}`, created_at: "", updated_at: "", last_consolidated: 0,
    metadata: { role_id: roleId }, messages: [],
  };
}

function response(method: string, payload: BridgeResponse["payload"] = {}, error: BridgeResponse["error"] = null): BridgeResponse {
  if (payload.page) payload = { ...payload, revision: 1, epoch: "test-process", active_turn: null };
  return { id: "request", type: "response", method, payload, error };
}

function updateRef<T>(ref: React.MutableRefObject<T>) {
  return (value: React.SetStateAction<T>) => {
    ref.current = typeof value === "function" ? (value as (current: T) => T)(ref.current) : value;
  };
}

async function mountSession() {
  const requests: Array<{
    request: Parameters<DesktopApi["invoke"]>[0];
    result: ReturnType<typeof deferred<BridgeResponse>>;
  }> = [];
  const feedback = createFeedbackRecorder();
  const activeSessionRef: React.MutableRefObject<SessionPayload | null> = { current: session() };
  const activeRoleIdRef = { current: "mira" };
  const sendingSessionsRef = { current: {} as Record<string, string> };
  const cancellingSessionsRef = { current: {} as Record<string, string> };
  const ignore = () => {};
  const args: DesktopSessionStateArgs = {
    activeSessionRef, activeRoleIdRef, sendingSessionsRef, cancellingSessionsRef,
    rolesRef: { current: [] }, roleSessionCacheRef: { current: { mira: session() } },
    mainViewRef: { current: { kind: "chat" } }, unreadCountsRef: { current: {} },
    openRoleRequestIdRef: { current: 0 },
    setActiveSession: updateRef(activeSessionRef), setActiveRoleId: updateRef(activeRoleIdRef),
    setSendingSessions: updateRef(sendingSessionsRef), setCancellingSessions: updateRef(cancellingSessionsRef),
    setRoles: ignore, setUnreadCounts: ignore, setSelectedAvatarAsset: ignore,
    setSelectedChatBackground: ignore, setActiveIllustration: ignore,
    feedback: feedback.reporter, reportSendFailure: (failure) => feedback.reporter.error(failure.message),
    applyRoleSnapshot: (role) => { activeRoleIdRef.current = role.id; },
    buildNavigationEntry: (view, roleId = "") => ({ view, activeRoleId: roleId, settingsSection: "models", settingsSubsection: "" }),
    pushNavigationEntry: ignore, replaceNavigationEntry: ignore,
  };
  let controller!: ReturnType<typeof useDesktopSessionState>;
  function Harness() {
    controller = useDesktopSessionState(args);
    return null;
  }
  const view = await mountTestComponent(null);
  const invoke: DesktopApi["invoke"] = (request) => {
    if (request.method === "remote.status") return Promise.resolve(response(request.method, { instance_id: "test-instance" }));
    if (request.method === "roles.list") return Promise.resolve(response(request.method, { roles: [] }));
    const result = deferred<BridgeResponse>();
    requests.push({ request, result });
    return result.promise;
  };
  Object.defineProperty(window, "miraDesktop", { configurable: true, value: { invoke } });
  await view.render(<Harness />);
  return {
    ...view, args, requests, feedback,
    get controller() { return controller; },
    send: () => controller.sendMessage({ content: "hello", attachments: [], replyTarget: null }),
    switchRole(roleId: string) {
      activeRoleIdRef.current = roleId;
      controller.commitActiveSession(session(roleId));
    },
  };
}

describe("useDesktopSessionState", () => {
  it("retains every fast desktop supplement and ignores old terminal ownership", async () => {
    const view = await mountSession();
    try {
      const sends = [view.send(), view.send(), view.send()];
      assert.equal(view.requests.length, 3);
      const turns = view.requests.map(({ request }) => String(request.payload.turn_id));
      view.controller.completeChatTurn("role:mira", turns[0]!);
      view.controller.completeChatTurn("role:mira", turns[1]!);
      assert.equal(view.controller.isCurrentChatTurn("role:mira", turns[2]!), true);
      // Older acknowledgements still reconcile their own optimistic user rows.
      for (const index of [2, 0, 1]) {
        const pending = view.requests[index]!;
        await act(async () => pending.result.resolve(response("chat.send", {
          session: { ...session(), metadata: { marker: index } },
          message: { id: `user-${index}`, seq: index + 1, role: "user", content: "hello", metadata: { client_message_id: pending.request.payload.client_message_id } },
        })));
      }
      assert.deepEqual(await Promise.all(sends), [true, true, true]);
      assert.deepEqual(view.args.activeSessionRef.current?.messages.map((message) => message.id), ["user-0", "user-1", "user-2"]);
      assert.equal(view.args.activeSessionRef.current?.metadata.marker, 2);
      assert.equal(view.controller.isCurrentChatTurn("role:mira", turns[2]!), true);
    } finally { await view.cleanup(); }
  });

  it("reconciles the user acknowledgement after completion and an assistant-only update", async () => {
    const view = await mountSession();
    try {
      const sending = view.send();
      const pending = view.requests[0]!;
      const turnId = String(pending.request.payload.turn_id);
      const optimisticRenderId = view.args.activeSessionRef.current?.messages[0]?.render_id;
      // The bridge settles the response, then synchronously publishes events from
      // the same stdout chunk before this send's Promise continuation can run.
      pending.result.resolve(response("chat.send", {
        session: session(),
        message: { id: "user-1", seq: 1, role: "user", content: "hello", metadata: { client_message_id: pending.request.payload.client_message_id } },
      }));
      view.controller.completeChatTurn("role:mira", turnId);
      view.controller.commitActiveSession(mergeSessionSummaryAndMessage(
        view.args.activeSessionRef.current, session(),
        { id: "assistant-1", seq: 2, role: "assistant", content: "reply", metadata: { turn_id: turnId } },
      ));
      assert.equal(view.controller.isCurrentChatTurn("role:mira", turnId), false);
      assert.equal(await sending, true);
      assert.deepEqual(view.args.activeSessionRef.current?.messages.map(({ id, seq }) => ({ id, seq })), [
        { id: "user-1", seq: 1 }, { id: "assistant-1", seq: 2 },
      ]);
      assert.equal(view.args.activeSessionRef.current?.messages[0]?.render_id, optimisticRenderId);
      assert.deepEqual(view.args.sendingSessionsRef.current, {});
    } finally { await view.cleanup(); }
  });

  it("clears a definitively rejected send so corrected content and attachments can be submitted", async () => {
    const view = await mountSession();
    try {
      const journal = new OperationJournal(window.localStorage);
      const sending = view.controller.sendMessage({ content: "hello", attachments: ["expired-upload"], replyTarget: null });
      const rejected = view.requests[0]!;
      await act(async () => rejected.result.resolve(response("chat.send", {}, {
        code: "invalid_request", message: "附件已失效", details: { request_outcome: "rejected" },
      })));
      assert.equal(view.requests[1]!.request.method, "chat.operation");
      view.requests[1]!.result.resolve(response("chat.operation", { found: false }));
      assert.equal(await sending, false);
      assert.deepEqual(journal.list("test-instance:local"), []);
      assert.equal(view.args.activeSessionRef.current?.messages.length, 0);
      assert.deepEqual(view.args.sendingSessionsRef.current, {});
      assert.deepEqual(view.feedback.messages("error"), ["附件已失效"]);

      const corrected = view.controller.sendMessage({ content: "corrected", attachments: ["fresh-upload"], replyTarget: null });
      const accepted = view.requests[2]!;
      assert.ok(accepted, "corrected content must reach the backend instead of being blocked by a stale journal");
      assert.notEqual(accepted.request.payload.operation_id, rejected.request.payload.operation_id);
      accepted.result.resolve(response("chat.send", {
        status: "completed", turn_id: accepted.request.payload.turn_id,
        message: { id: "user-1", role: "user", content: "corrected", metadata: { client_message_id: accepted.request.payload.client_message_id } },
      }));
      assert.equal(await corrected, true);
      assert.deepEqual(view.args.activeSessionRef.current?.messages.map(message => message.content), ["corrected"]);
      assert.deepEqual(journal.list("test-instance:local"), []);
    } finally { await view.cleanup(); }
  });

  for (const failure of ["server error", "transport timeout"] as const) {
    it(`retains an uncertain source-role send after ${failure} and reuses its identity when explicitly retried`, async () => {
      const view = await mountSession();
      try {
        const sending = view.send();
        const originalPayload = view.requests[0]!.request.payload;
        view.switchRole("other");
        await act(async () => {
          if (failure === "transport timeout") view.requests[0]!.result.reject(new Error("timed out after submission"));
          else view.requests[0]!.result.resolve(response("chat.send", {}, { code: "invalid_request", message: "send failed" }));
        });
        assert.equal(view.requests[1]!.request.method, "chat.operation");
        await act(async () => view.requests[1]!.result.resolve(response("chat.operation", { found: false })));
        assert.equal(view.requests.length, 2);
        assert.equal(await sending, false);
        assert.equal(view.args.roleSessionCacheRef.current.mira?.messages[0]?.metadata?.client_message_id, originalPayload.client_message_id);
        assert.equal(view.args.activeSessionRef.current?.key, "role:other");
        assert.deepEqual(view.args.sendingSessionsRef.current, { "role:mira": "mira" });
        assert.match(view.feedback.messages("error")[0] ?? "", /发送结果尚未确认/);
        view.switchRole("mira");
        const retry = view.send();
        const retried = view.requests[2]!;
        assert.equal(retried.request.payload.operation_id, originalPayload.operation_id);
        assert.equal(retried.request.payload.turn_id, originalPayload.turn_id);
        assert.equal(retried.request.payload.client_message_id, originalPayload.client_message_id);
        retried.result.resolve(response("chat.send", {
          status: "completed", turn_id: originalPayload.turn_id,
          message: { id: "user-1", role: "user", content: "hello", metadata: { client_message_id: originalPayload.client_message_id } },
        }));
        assert.equal(await retry, true);
        assert.deepEqual(view.args.activeSessionRef.current?.messages.map(message => message.id), ["user-1"]);
        assert.equal(window.localStorage.length, 0);
      } finally { await view.cleanup(); }
    });
  }

  it("keeps a late send acknowledgement in the source role cache after switching roles", async () => {
    const view = await mountSession();
    try {
      const sending = view.send();
      const pending = view.requests[0]!;
      view.switchRole("other");
      pending.result.resolve(response("chat.send", {
        session: session(),
        message: { id: "user-1", seq: 1, role: "user", content: "hello", metadata: { client_message_id: pending.request.payload.client_message_id } },
      }));
      assert.equal(await sending, true);
      assert.equal(view.args.activeSessionRef.current?.key, "role:other");
      assert.deepEqual(view.args.roleSessionCacheRef.current.mira?.messages.map((message) => message.id), ["user-1"]);
    } finally { await view.cleanup(); }
  });

  it("keeps a cancellation acknowledgement in the source role cache after switching roles", async () => {
    const view = await mountSession();
    try {
      const sending = view.send();
      const pendingSend = view.requests[0]!;
      pendingSend.result.resolve(response("chat.send", { session: session(), message: { id: "user-1", role: "user", content: "hello" } }));
      await sending;
      const cancelling = view.controller.cancelChatTurn("role:mira", "mira");
      view.switchRole("other");
      view.requests[1]!.result.resolve(response("chat.cancel", {
        status: "interrupted", session: session(),
        message_payload: { id: "assistant-1", role: "assistant", content: "partial", metadata: { turn_id: pendingSend.request.payload.turn_id } },
      }));
      assert.equal(await cancelling, true);
      assert.equal(view.args.activeSessionRef.current?.key, "role:other");
      assert.equal(view.args.roleSessionCacheRef.current.mira?.messages.at(-1)?.id, "assistant-1");
      assert.deepEqual(view.args.sendingSessionsRef.current, {});
    } finally { await view.cleanup(); }
  });

  for (const staleRequest of ["chat.send", "chat.cancel", "chat.retry"]) {
    it(`ignores a failed ${staleRequest} response after a new turn takes ownership`, async () => {
      const view = await mountSession();
      try {
        let oldOperation: Promise<boolean>;
        if (staleRequest === "chat.retry") {
          view.controller.commitActiveSession({ ...session(), messages: [
            { id: "u1", role: "user", content: "previous" },
            { role: "error", content: "failed" },
          ] });
          oldOperation = view.controller.retryFailedChatTurn(findRetryableChatErrorKey(view.args.activeSessionRef.current!.messages));
        } else {
          oldOperation = view.send();
        }
        const oldTurnId = String(view.requests[0]!.request.payload.turn_id);
        let oldRequest = view.requests[0]!;
        if (staleRequest === "chat.cancel") {
          oldRequest.result.resolve(response("chat.send", { session: session(), message: { id: "u1", role: "user", content: "hello" } }));
          await oldOperation;
          oldOperation = view.controller.cancelChatTurn("role:mira", "mira");
          oldRequest = view.requests[1]!;
        }
        view.controller.completeChatTurn("role:mira", oldTurnId);
        const nextOperation = view.send();
        const nextRequest = view.requests.at(-1)!;
        const nextTurnId = String(nextRequest.request.payload.turn_id);
        await act(async () => oldRequest.result.resolve(response(staleRequest, {}, { code: "invalid_request", message: "old failure" })));
        if (staleRequest === "chat.send") {
          assert.equal(view.requests.at(-1)!.request.method, "chat.operation");
          view.requests.at(-1)!.result.resolve(response("chat.operation", { found: false }));
        }
        assert.equal(await oldOperation, false);
        assert.equal(view.controller.isCurrentChatTurn("role:mira", nextTurnId), true);
        assert.equal(view.args.sendingSessionsRef.current["role:mira"], "mira");
        assert.deepEqual(view.feedback.entries, []);
        assert.equal(view.args.activeSessionRef.current!.messages.at(-1)?.role, "user");
        nextRequest.result.resolve(response("chat.send", { session: session(), message: { id: "u2", role: "user", content: "hello" } }));
        await nextOperation;
        if (staleRequest === "chat.send") {
          assert.deepEqual(new OperationJournal(window.localStorage).list("test-instance:local").map(item => item.turnId), [oldTurnId]);
        }
      } finally { await view.cleanup(); }
    });
  }

  it("ignores a successful send acknowledgement belonging to an older turn", async () => {
    const view = await mountSession();
    try {
      const oldOperation = view.send();
      const oldRequest = view.requests[0]!;
      view.controller.completeChatTurn("role:mira", String(oldRequest.request.payload.turn_id));
      const nextOperation = view.send();
      const nextRequest = view.requests[1]!;
      const before = view.args.activeSessionRef.current;
      oldRequest.result.resolve(response("chat.send", { session: session(), message: { id: "stale-user", role: "user", content: "stale" } }));
      assert.equal(await oldOperation, true);
      assert.equal(view.args.activeSessionRef.current, before);
      assert.equal(view.controller.isCurrentChatTurn("role:mira", String(nextRequest.request.payload.turn_id)), true);
      assert.deepEqual(view.feedback.entries, []);
      nextRequest.result.resolve(response("chat.send", { session: session(), message: { id: "u2", role: "user", content: "hello" } }));
      await nextOperation;
    } finally { await view.cleanup(); }
  });

  it("ignores a successful acknowledgement invalidated by a bridge reset without a new turn", async () => {
    const view = await mountSession();
    try {
      const sending = view.send();
      view.controller.clearAllSendingSessions();
      const before = view.args.activeSessionRef.current;
      view.requests[0]!.result.resolve(response("chat.send", { session: session(), message: { id: "stale-user", role: "user", content: "stale" } }));
      assert.equal(await sending, true);
      assert.equal(view.args.activeSessionRef.current, before);
    } finally { await view.cleanup(); }
  });

  it("keeps completed turns inactive for cancellation requests and late cancellation failures", async () => {
    const view = await mountSession();
    try {
      const sending = view.send();
      const pending = view.requests[0]!;
      const turnId = String(pending.request.payload.turn_id);
      pending.result.resolve(response("chat.send", { session: session(), message: { id: "user-1", role: "user", content: "hello" } }));
      await sending;
      const cancelling = view.controller.cancelChatTurn("role:mira", "mira");
      view.controller.completeChatTurn("role:mira", turnId);
      view.requests[1]!.result.resolve(response("chat.cancel", {}, { code: "failed", message: "already done" }));
      assert.equal(await cancelling, false);
      assert.equal(await view.controller.cancelChatTurn("role:mira", "mira"), false);
      assert.equal(view.requests.length, 2);
      assert.deepEqual(view.feedback.entries, []);
      assert.equal(view.controller.isCurrentChatTurn("role:mira", turnId), false);
    } finally { await view.cleanup(); }
  });

  it("drops a recovery snapshot superseded by a bridge reset and a new turn", async () => {
    const view = await mountSession();
    try {
      const oldOperation = view.controller.openRole("mira", null, { recordHistory: false });
      const recovery = view.requests[0]!;
      assert.equal(recovery.request.method, "session.sync");
      view.controller.clearAllSendingSessions();
      let nextOperation!: Promise<boolean>;
      await act(async () => { nextOperation = view.send(); });
      const nextRequest = view.requests[1]!;
      const before = view.args.activeSessionRef.current;
      recovery.result.resolve(response("session.sync", {
        session: session(), page: { messages: [], limit: 50, has_more: false, oldest_seq: null, newest_seq: null, total_count: 0, before_seq: null, next_before_seq: null },
      }));
      assert.equal(await oldOperation, false);
      assert.equal(view.args.activeSessionRef.current, before);
      assert.equal(view.controller.isCurrentChatTurn("role:mira", String(nextRequest.request.payload.turn_id)), true);
      nextRequest.result.resolve(response("chat.send", { session: session(), message: { id: "u2", role: "user", content: "hello" } }));
      await nextOperation;
    } finally { await view.cleanup(); }
  });
  it("discards an older role-open response after a newer navigation completes", async () => {
    const view = await mountSession();
    try {
      const first = view.controller.openRole("first");
      const second = view.controller.openRole("second");
      const openPayload = (roleId: string) => ({ session: session(roleId), page: {
        messages: [], limit: 50, has_more: false, oldest_seq: null, newest_seq: null,
        total_count: 0, before_seq: null, next_before_seq: null,
      } });
      assert.equal(view.requests[1]!.request.method, "session.sync");
      view.requests[1]!.result.resolve(response("session.sync", openPayload("second")));
      assert.equal(await second, true);
      view.requests[0]!.result.resolve(response("session.sync", openPayload("first")));
      assert.equal(await first, false);
      assert.equal(view.args.activeSessionRef.current?.key, "role:second");
      assert.equal(view.args.activeRoleIdRef.current, "second");
    } finally { await view.cleanup(); }
  });
});
