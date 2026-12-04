import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { X } from "@phosphor-icons/react";
import type { ClientPhoneConversation, ClientResource } from "../api/responses.generated";
import { useClientApplication } from "../application/ClientApplication";
import { useClientOverlay } from "../navigation/ClientNavigation";
import { compactIconButtonClass, compactTextButtonClass, dialogBackdropClass } from "../shared/styles";
import { createPhoneMessageStream } from "./phoneMessageStream";
import { phoneChatTimeline } from "./phoneChatTimeline";
import { phoneChatItems } from "./phoneChatPresentation";
import { PhoneMessageRow } from "./PhoneMessageRow";
import { usePhoneChatScroll } from "./usePhoneChatScroll";
import { usePhoneClock } from "./usePhoneClock";

/** Independent paging streams retain the original complete-window and scroll algorithms. */
export function PhoneMessages({ roleId, conversation, onMember }: {
  roleId: string; conversation: ClientPhoneConversation; onMember?: (id: string) => void;
}) {
  const services = useClientApplication();
  const session = useSyncExternalStore(services.sessions.subscribe, services.sessions.getSnapshot, services.sessions.getSnapshot);
  const said = useMemo(() => createPhoneMessageStream(services, roleId, conversation.thread_id, "conversation", true), [services, roleId, conversation.thread_id]);
  const heard = useMemo(() => createPhoneMessageStream(services, roleId, conversation.thread_id, "listening", conversation.chat_type === "group"), [services, roleId, conversation.thread_id, conversation.chat_type]);
  const a = useSyncExternalStore(said.subscribe, said.getSnapshot, said.getSnapshot);
  const b = useSyncExternalStore(heard.subscribe, heard.getSnapshot, heard.getSnapshot);
  useEffect(() => {
    void said.refresh(); void heard.refresh();
    return () => { said.dispose(); heard.dispose(); };
  }, [said, heard]);
  const timeline = useMemo(() => a.messages && b.messages
    ? phoneChatTimeline({ messages: a.messages, hasMore: a.hasMore }, { messages: b.messages, hasMore: b.hasMore }) : null,
  [a.messages, a.hasMore, b.messages, b.hasMore]);
  const loadOlder = useCallback(() => timeline?.hasMore && !a.loading && !b.loading
    ? (timeline.olderFrom === "listening" ? heard : said).loadOlder() : Promise.resolve(),
  [timeline, a.loading, b.loading, said, heard]);
  const { viewportRef, contentRef, onScroll } = usePhoneChatScroll({ messages: timeline?.messages ?? null, hasMore: Boolean(timeline?.hasMore), loadOlder });
  const now = usePhoneClock();
  const items = useMemo(() => phoneChatItems(timeline?.messages ?? [], now), [timeline, now]);
  const [preview, setPreview] = useState<ClientResource | null>(null);
  useClientOverlay(Boolean(preview), { dismiss: () => setPreview(null) });
  return <>
    <div ref={viewportRef} className="min-h-0 overflow-y-auto" onScroll={onScroll}>
      {(a.error || b.error) ? <div role="alert">{a.error || b.error}
        <button className={compactTextButtonClass} onClick={() => { if (a.error) void said.refresh(); if (b.error) void heard.refresh(); }}>重试</button>
      </div> : null}
      {!timeline && !a.error && !b.error ? <p role="status">正在读取聊天记录…</p> : null}
      <div ref={contentRef}>
        {timeline?.hasMore ? <button className={compactTextButtonClass} disabled={a.loading || b.loading} onClick={() => void loadOlder()}>加载更早消息</button> : null}
        <ol aria-label={`${conversation.display_name} 聊天记录`} className="m-0 grid list-none gap-2.5 p-0 py-3">
          {items.map(item => item.kind === "time" ? (
            <li key={item.key} className="justify-self-center"><span className="surface-glass rounded-full px-2 text-caption tabular-nums text-ink-muted">{item.label}</span></li>
          ) : <PhoneMessageRow key={item.key} row={item.message} role={session.roles.find(role => role.id === roleId)} open={setPreview} onMember={onMember} />)}
        </ol>
      </div>
    </div>
    <Dialog.Root open={Boolean(preview)} onOpenChange={open => { if (!open) setPreview(null); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className={dialogBackdropClass} />
        <Dialog.Popup aria-label="图片预览" className="motion-dialog fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2">
          {preview?.url ? <img src={preview.url} alt={preview.name} className="max-h-[calc(100dvh-4rem)] max-w-[calc(100vw-4rem)] rounded-md" /> : null}
          <Dialog.Close className={compactIconButtonClass} aria-label="关闭图片预览"><X /></Dialog.Close>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
