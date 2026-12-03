import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientApplicationProvider } from "../application/ClientApplication";
import { roleHarness, testRole } from "../roles/roleTestHarness";
import { useWebMessageNavigation } from "./useWebMessageNavigation";

test("Web quotes load persisted off-page targets, keep local keys off the wire, and cancel after leaving chat", async () => {
  const h = roleHarness(), sessions = h.services.sessions;
  await sessions.identify(); sessions.resetConnection({ connectionId: "connection", epoch: "epoch" });
  sessions.setRoles([testRole()]);
  const summary = { key: "role:joye", created_at: "", updated_at: "", last_consolidated: 0, metadata: { role_id: "joye" }, revision: 1 };
  const opening = sessions.sync("joye"), initial = await h.next("session.sync");
  initial.ok({ session: summary, page: { messages: [{ id: "new", seq: 10, role: "assistant", content: "new" }], limit: 1,
    has_more: true, oldest_seq: 10, newest_seq: 10, session_oldest_seq: 1, session_newest_seq: 10,
    total_count: 10, before_seq: null, next_before_seq: 10, revision: 1 }, revision: 1, epoch: "epoch",
    connection_id: "connection", watermark: 0, observed_watermark: 0, active_turn: null });
  await opening;
  let hook!: ReturnType<typeof useWebMessageNavigation>;
  let allowed = false;
  function Harness({ active = true }: { active?: boolean }) {
    hook = useWebMessageNavigation("joye", active, async (_id, current) => allowed && current());
    return <div>{hook.highlightedMessageKey}</div>;
  }
  const render = (active = true) => <ClientApplicationProvider services={h.services}><Harness active={active} /></ClientApplicationProvider>;
  const view = await mountTestComponent(render());
  try {
    await act(() => hook.jumpToMessage({ messageId: "old" }));
    assert.equal(h.pending.length, 0, "denied whole-route guard cannot start a read");
    allowed = true;
    await act(() => hook.jumpToMessage({ messageKey: "assistant-9" }));
    assert.equal(h.pending.length, 0, "a local DOM key must never become a wire ID");
    await act(() => hook.jumpToMessage({ messageId: "old" }));
    const around = await h.next("session.messagesAround");
    assert.deepEqual(around.payload, { role_id: "joye", message_id: "old" });
    await act(() => around.ok({ role_id: "joye", epoch: "epoch", revision: 1, session: summary,
      around: { messages: [{ id: "old", seq: 1, role: "assistant", content: "old" }], target_message_id: "old",
        session_key: "role:joye", has_more_before: false, has_more_after: true, oldest_seq: 1, newest_seq: 1, total_count: 10, context: 20 } }));
    assert.equal(hook.highlightedMessageKey, "old");
    assert.equal(sessions.readSession("joye")?.pagination?.next_before_seq, 10);
    let scrolled = 0;
    await act(() => hook.onMessageNavigationTargetMounted("old", view.container, (_element, settled) => { scrolled++; settled?.(); }));
    assert.equal(scrolled, 1);
    await view.render(render(false));
    assert.equal(hook.highlightedMessageKey, "");
    hook.onMessageNavigationTargetMounted("old", view.container, () => { scrolled++; });
    assert.equal(scrolled, 1, "the old mounted callback cannot scroll after the chat route left");
  } finally { await view.cleanup(); sessions.disconnect(); }
});
