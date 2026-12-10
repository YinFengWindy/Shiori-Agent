import React, { useEffect, useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { MobileChatToolPage } from "../mobile/MobileChatToolPage";
import { MobileSheet } from "../mobile/MobileUI";
import { X } from "@phosphor-icons/react";
import { iconButtonClass } from "@yinfengwindy/shiori-sdk";
import { dialogBackdropClass } from "../shared/styles";
import { useClientOverlay } from "../navigation/ClientNavigation";
import { useClientSearch } from "../search/useClientSearch";
import { ClientSearchView } from "../search/ClientSearchView";
import type { RoleSearchResult } from "../search/clientSearch";

function useWebSearchContent(open: boolean) {
  const [query, setQuery] = useState("");
  const { results, loading, error, hasMore, more, retry } = useClientSearch({ open, query });
  return { query, onQuery: setQuery, results, loading, error, hasMore, onMore: more, onRetry: retry };
}

/** The chat route uses the same search and result selection as the global entry. */
export function MobileChatSearchPage({ onBack, onSelect }: {
  onBack(): void;
  onSelect(result: RoleSearchResult): void;
}) {
  const search = useWebSearchContent(true);
  return <MobileChatToolPage title="搜索消息" onBack={onBack} scroll="content" className="mobile-chat-tool-search">
    <ClientSearchView {...search} onSelect={onSelect} />
  </MobileChatToolPage>;
}

/** Browser search supplies only dialog state around the shared search owner. */
export function WebSearchDialog({ open, mobile, onClose, onSelect }: { open: boolean; mobile: boolean; onClose(): void; onSelect(result: RoleSearchResult): void }) {
  const search = useWebSearchContent(open);
  useClientOverlay(open, { dismiss: onClose });
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // The native sheet has now opened and can transfer focus from its close button.
    if (mobile && open) input.current?.focus({ preventScroll: true });
  }, [mobile, open]);
  const content = <ClientSearchView {...search} inputRef={input} onSelect={onSelect} />;
  if (mobile) return <MobileSheet open={open} title="搜索" closeLabel="关闭搜索" className="mobile-search-sheet" onOpenChange={next => { if (!next) onClose(); }}>
    {open ? content : null}
  </MobileSheet>;
  return <Dialog.Root open={open} onOpenChange={next => { if (!next) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className={dialogBackdropClass} />
      <Dialog.Popup className="motion-dialog fixed left-1/2 top-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-[min(42rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-xl border border-line bg-surface p-4 shadow-panel">
        <header className="flex items-center justify-between gap-2 pb-3">
          <Dialog.Title className="font-display text-title-sm">搜索</Dialog.Title>
          <button type="button" className={iconButtonClass} aria-label="关闭搜索" onClick={onClose}><X /></button>
        </header>
        <Dialog.Description className="sr-only">搜索角色或聊天消息</Dialog.Description>
        {content}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
