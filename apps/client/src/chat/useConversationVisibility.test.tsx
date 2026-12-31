import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act, useRef } from "react";
import type { SessionMessage } from "@yinfengwindy/shiori-sdk";
import { mountTestComponent } from "@yinfengwindy/shiori-sdk/testing";
import { ClientHostProvider } from "../platform/ClientHost";
import { testHost, testResource } from "../roles/roleTestHarness";
import { ChatMessageRow } from "./ChatMessageRow";
import { useConversationVisibility, type ConversationView, type ReportRead } from "./useConversationVisibility";

async function chat(messages: Partial<SessionMessage>[], mobileHeight?: number) {
  const frames = new Map<number, FrameRequestCallback>();
  let serial = 0;
  const view = await mountTestComponent(null, { windowGlobals: {
    requestAnimationFrame: (fn: FrameRequestCallback) => { frames.set(++serial, fn); return serial; },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  } });
  const screen = Object.assign(new window.EventTarget(), { offsetTop: 0, offsetLeft: 0, width: 240, height: mobileHeight });
  if (mobileHeight) Object.defineProperty(window, "visualViewport", { configurable: true, value: screen });
  const host = testHost({ mediaInfo: id => {
    if (id === "file") return { ...testResource(id), kind: "file", name: "note.txt" };
    return id === "photo" ? testResource(id) : undefined;
  } });
  const session = { key: "role:joye", created_at: "", updated_at: "", messages: messages.map((message, seq) => ({
    id: `m${seq}`, seq, timestamp: String(seq), content: "好", role: "assistant", ...message,
  })) };
  const notices: (ConversationView | null)[] = [], reads: number[] = [];
  const reportRead: ReportRead = (_role, _key, row) => reads.push(row.seq!);
  const reportViewing = (current: ConversationView | null) => notices.push(current);
  function Chat({ visible }: { visible: boolean }) {
    const list = useRef<HTMLDivElement | null>(null);
    useConversationVisibility({ list, roleId: "joye", session, visible, reportViewing, reportRead });
    return <ClientHostProvider host={host}><div ref={list}>{session.messages.map((row, index) => (
      <ChatMessageRow key={row.id} index={index} renderKey={row.id} message={row} activeRole={null}
        animateEnter={false} sending={false} retryable={false} isHighlighted={false} onJumpToMessage={() => {}}
        onOpenContextMenu={() => {}} onOpenImagePreview={() => {}} onRetryMessage={() => {}} />
    ))}</div></ClientHostProvider>;
  }
  Object.defineProperty(document, "hasFocus", { configurable: true, value: () => true });
  await view.render(<Chat visible />);
  const list = view.container.firstElementChild!;
  const rows = [...list.children];
  let offset = 0, cover: "all" | "content" | undefined;
  // happy-dom has no layout. The author and time bookend a short, left-aligned reply;
  // the center of the list hits empty row space even when the reply is covered.
  list.getBoundingClientRect = () => new window.DOMRect(0, 0, 240, 90);
  const targets = rows.map((row, index) => {
    const top = () => index * 90 - offset;
    row.getBoundingClientRect = () => new window.DOMRect(0, top(), 240, 90);
    const target = row.querySelector("p, img, a .truncate");
    if (target) target.getBoundingClientRect = () => target.tagName === "IMG"
      ? new window.DOMRect(44, top() + 20, 60, 48) : new window.DOMRect(56, top() + 30, 16, 18);
    return target;
  });
  const createRange = document.createRange.bind(document);
  document.createRange = () => {
    const range = createRange();
    Object.defineProperty(range, "getClientRects", { value: () => [range.startContainer.parentElement!.getBoundingClientRect()] });
    return range;
  };
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: (x: number, y: number) => {
    if (cover === "all") return document.body;
    const index = Math.floor((y + offset) / 90);
    const target = targets[index], rect = target?.getBoundingClientRect();
    if (rect && x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom) return cover ? document.body : target;
    return rows[index] ?? list;
  } });
  async function sample(target: EventTarget, event: string) {
    await act(async () => {
      target.dispatchEvent(new window.Event(event));
      const callbacks = [...frames.values()]; frames.clear();
      for (const callback of callbacks) callback(0);
    });
  }
  function scroll(next: number, overlay?: typeof cover) {
    offset = next; cover = overlay;
    return sample(list, "scroll");
  }
  function resize(height: number) {
    screen.height = height;
    return sample(screen, "resize");
  }
  return { reads, notices, scroll, resize, list, hide: () => view.render(<Chat visible={false} />), cleanup: view.cleanup };
}

test("a virtualized chat silences its own group but only acknowledges visible, uncovered, persisted rows", async () => {
  const { notices, reads, scroll, hide, cleanup } = await chat([{}, {}, { streaming: true }]);
  try {
    await scroll(0);
    assert.deepEqual(notices, [{ roleId: "joye", sessionKey: "role:joye" }]);
    assert.deepEqual(reads, [0]);
    await scroll(90, "all");
    assert.equal(notices.at(-1), null);
    assert.deepEqual(reads, [0]);
    await scroll(180);
    assert.deepEqual(reads, [0], "a streaming placeholder isn't committed");
    await scroll(90);
    assert.deepEqual(reads, [0, 1]);
    await hide();
    assert.equal(notices.at(-1), null);
  } finally { await cleanup(); }
});

test("timestamp, author, whitespace, a two-pixel sliver and a covered short reply cannot advance the read cursor", async () => {
  const { notices, reads, scroll, cleanup } = await chat([{}, { content: "  " }, {}]);
  try {
    await scroll(70); // Only the timestamp of m0 and empty m1.
    await scroll(92); // Two pixels of m2.
    await scroll(115); // The author of m2, not its text.
    await scroll(122); // Two pixels of the text itself.
    await scroll(180, "content");
    assert.deepEqual(notices, [{ roleId: "joye", sessionKey: "role:joye" }]);
    assert.deepEqual(reads, []);
    await scroll(180);
    assert.deepEqual(reads, [2]);
  } finally { await cleanup(); }
});

test("the mobile keyboard can hide text without hiding the open conversation", async () => {
  const { notices, reads, scroll, resize, cleanup } = await chat([{}], 32);
  try {
    await scroll(0);
    assert.deepEqual(notices, [{ roleId: "joye", sessionKey: "role:joye" }]);
    assert.deepEqual(reads, []);
    await resize(90);
    assert.deepEqual(reads, [0]);
  } finally { await cleanup(); }
});

test("media-only rows require an exposed loaded image or file label, not the attachment grid", async () => {
  const { reads, list, scroll, cleanup } = await chat(["photo", "file", "missing"].map(id => ({ content: "", media: [id] })));
  try {
    await scroll(0);
    assert.deepEqual(reads, [], "the image is still a hidden placeholder");
    const image = list.querySelector("img")!;
    Object.defineProperties(image, { naturalWidth: { value: 60 }, naturalHeight: { value: 48 } });
    await act(async () => { image.dispatchEvent(new window.Event("load")); });
    await scroll(-68); // Only the top two pixels of the image.
    await scroll(0, "content");
    assert.deepEqual(reads, []);
    await scroll(0);
    await scroll(90, "content");
    assert.deepEqual(reads, [0]);
    await scroll(90);
    await scroll(180); // The unavailable-file placeholder has no attachment name.
    assert.deepEqual(reads, [0, 1]);
  } finally { await cleanup(); }
});
