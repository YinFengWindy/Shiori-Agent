import { type ComponentProps } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { ClientSearchView } from "../../../../client/src/search/ClientSearchView";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { useClientOverlay } from "../../../../client/src/navigation/ClientNavigation";
import { desktopClientHost } from "../client/desktopClientHost";
import { emptyStateLines } from "../shared/mascot/mascotLines";
import { MascotEmptyState } from "../shared/mascot/MascotSpeech";
import { useMascotEnabled } from "../shared/mascot/useMascotEnabled";
import { dialogBackdropClass } from "../shared/styles";

type Props = {
  open: boolean; query: string; searching: boolean;
  results: ComponentProps<typeof ClientSearchView>["results"];
  error?: string; hasMore?: boolean; onMore?(): void; onRetry?(): void;
  onClose(): void; onSelectResult: ComponentProps<typeof ClientSearchView>["onSelect"]; onUpdateQuery(value: string): void;
};

/** Desktop search decoration around the shared results, errors and paging controls. */
export function RoleSearchDialog({ open, query, searching, results, error = "", hasMore = false, onMore, onRetry, onClose, onSelectResult, onUpdateQuery }: Props) {
  useClientOverlay(open, { dismiss: onClose });
  const mascot = useMascotEnabled();
  const empty = <div className="grid min-h-48 place-items-center p-4 text-body-sm text-ink-muted" data-testid="role-search-empty">
    {query.trim() && mascot ? <MascotEmptyState line={emptyStateLines.noSearchResults} layout="side" size="compact" testId="role-search-empty" />
      : query.trim() ? "没有找到匹配结果" : "搜索角色名或消息内容"}
  </div>;
  return <Dialog.Root open={open} onOpenChange={next => { if (!next) onClose(); }}><Dialog.Portal>
    <Dialog.Backdrop className={dialogBackdropClass} />
    <Dialog.Popup className="role-search-panel fixed left-1/2 top-14 z-50 grid max-h-[76dvh] w-[min(48rem,calc(100vw-2rem))] -translate-x-1/2 overflow-hidden rounded-xl bg-surface p-4 shadow-panel" aria-label="搜索">
      <Dialog.Title className="sr-only">搜索</Dialog.Title><Dialog.Description className="sr-only">搜索角色或聊天消息</Dialog.Description>
      <ClientHostProvider host={desktopClientHost}>
        <ClientSearchView query={query} loading={searching} results={results} error={error} hasMore={hasMore}
          onQuery={onUpdateQuery} onSelect={onSelectResult} onMore={() => onMore?.()} onRetry={() => onRetry?.()} empty={empty} />
      </ClientHostProvider>
    </Dialog.Popup>
  </Dialog.Portal></Dialog.Root>;
}
