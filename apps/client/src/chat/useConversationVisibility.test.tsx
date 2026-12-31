import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act, useRef } from "react";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { useConversationVisibility, type ConversationView, type ReportRead } from "./useConversationVisibility";

test("a virtualized chat silences its own group but only acknowledges visible, uncovered, persisted rows", async () => {
  const frames = new Map<number, FrameRequestCallback>();
  let serial = 0;
  const view = await mountTestComponent(null, { windowGlobals: {
    requestAnimationFrame: (fn: FrameRequestCallback) => { frames.set(++serial, fn); return serial; },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  } });
  const session = { key: "role:joye", created_at: "", updated_at: "", messages: [0, 1, 2].map(seq => ({
    id: `m${seq}`, seq, timestamp: String(seq), content: "saved", role: "assistant", streaming: seq === 2,
  })) };
  const notices: (ConversationView | null)[] = [], reads: number[] = [];
  const reportRead: ReportRead = (_role, _key, row) => reads.push(row.seq!);
  const reportViewing = (current: ConversationView | null) => notices.push(current);
  function Chat({ visible }: { visible: boolean }) {
    const list = useRef<HTMLDivElement | null>(null);
    useConversationVisibility({ list, roleId: "joye", session, visible, reportViewing, reportRead });
    return <div ref={list}>{session.messages.map(row => <article key={row.id} data-message-key={row.id} />)}</div>;
  }
  try {
    Object.defineProperty(document, "hasFocus", { configurable: true, value: () => true });
    await view.render(<Chat visible />);
    const list = view.container.firstElementChild!;
    const rows = [...list.children];
    let offset = 0, covered = false;
    const bounds = (top: number, height: number) => new window.DOMRect(0, top, 240, height);
    Object.defineProperty(list, "getBoundingClientRect", { value: () => bounds(0, 90) });
    rows.forEach((row, index) => Object.defineProperty(row, "getBoundingClientRect", { value: () => bounds(index * 90 - offset, 90) }));
    Object.defineProperty(document, "elementFromPoint", { configurable: true, value: (_: number, y: number) =>
      covered ? document.body : rows[Math.floor((y + offset) / 90)] });
    async function scroll(next: number) {
      offset = next;
      await act(async () => {
        list.dispatchEvent(new window.Event("scroll"));
        const callbacks = [...frames.values()]; frames.clear();
        for (const callback of callbacks) callback(0);
      });
    }
    await scroll(0);
    assert.deepEqual(notices, [{ roleId: "joye", sessionKey: "role:joye" }]);
    assert.deepEqual(reads, [0]);
    covered = true;
    await scroll(90);
    assert.equal(notices.at(-1), null);
    assert.deepEqual(reads, [0]);
    covered = false;
    await scroll(180);
    assert.deepEqual(reads, [0], "a streaming placeholder isn't committed");
    await scroll(90);
    assert.deepEqual(reads, [0, 1]);
    await view.render(<Chat visible={false} />);
    assert.equal(notices.at(-1), null);
  } finally { await view.cleanup(); }
});
