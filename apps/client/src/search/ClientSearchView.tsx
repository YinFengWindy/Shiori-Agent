import React from "react";
import { inputClass, ghostButtonClass } from "@yinfengwindy/shiori-sdk";
import { useClientHost } from "../platform/ClientHost";
import type { RoleSearchResult } from "./clientSearch";

/** Portable search content; shells own the page/dialog and optional mascot slot. */
export function ClientSearchView({ query, loading, error, results, hasMore, onQuery, onSelect, onMore, onRetry, empty, inputRef }: {
  inputRef?: React.Ref<HTMLInputElement>; query: string; loading: boolean; error: string; results: RoleSearchResult[]; hasMore: boolean;
  onQuery(value: string): void; onSelect(result: RoleSearchResult): void; onMore(): void; onRetry(): void; empty?: React.ReactNode;
}) {
  const host = useClientHost();
  return <div className="grid min-h-0 gap-3">
    <input ref={inputRef} className={inputClass} autoFocus aria-label="搜索角色或消息" placeholder="搜索角色名或消息内容" value={query} onChange={event => onQuery(event.target.value)} />
    <div className="grid min-h-0 gap-2 overflow-y-auto">
      {results.map(result => <button type="button" className="flex items-start gap-3 rounded-md p-3 text-left hover:bg-surface-hover" key={`${result.roleId}:${result.matchedMessageId ?? 'role'}`} onClick={() => onSelect(result)}>
        {result.avatarResourceId ? <img className="h-10 w-10 rounded-full object-cover" src={host.assetUrl(result.avatarResourceId)} alt="" /> : null}
        <span className="grid min-w-0 gap-1"><span className="font-semibold">{result.roleName}</span><span className="whitespace-pre-wrap break-words text-body-sm text-ink-secondary">{result.matchedMessagePreview}</span></span>
      </button>)}
      {error ? <div role="alert">{error}<button className={ghostButtonClass} onClick={onRetry}>重试</button></div> : !results.length && !loading ? empty ?? <div role="status">{query.trim() ? "没有找到匹配结果" : "搜索角色名或消息内容"}</div> : null}
      {loading ? <div role="status">正在搜索…</div> : null}
      {hasMore ? <button type="button" className={ghostButtonClass} disabled={loading} onClick={onMore}>更多消息</button> : null}
    </div>
  </div>;
}
