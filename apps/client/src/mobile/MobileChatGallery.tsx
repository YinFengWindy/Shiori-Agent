import React from "react";
import type { ClientChatImageEntry } from "../chat/chatImageHistory";
import { useChatMediaSource } from "../chat/useChatMediaSource";

function GalleryThumbnail({ entry, position, onSelect }: {
  entry: ClientChatImageEntry; position: number; onSelect(key: string): void;
}) {
  const source = useChatMediaSource(entry.resourceId);
  return <button type="button" aria-label={`查看第 ${position} 张图片`} onClick={() => onSelect(entry.historyKey)}>
    {source.failed ? <span>预览不可用</span> : <img key={source.attempt} src={source.url} alt="" decoding="async" loading="lazy" onLoad={source.onLoad} onError={source.onError} />}
  </button>;
}

/** Pick an image from the conversation's complete media history before opening the shared viewer. */
export function MobileChatGallery({ entries, loading, error, onSelect }: {
  entries: readonly ClientChatImageEntry[]; loading: boolean; error: string; onSelect(key: string): void;
}) {
  if (!entries.length) return error ? null : <p className="mobile-gallery-empty" role="status">{loading ? "正在读取图片…" : "聊天中还没有图片"}</p>;
  return <div className="mobile-gallery-grid">
    {entries.map((entry, index) => <GalleryThumbnail key={entry.historyKey} entry={entry} position={index + 1} onSelect={onSelect} />)}
  </div>;
}
