import React from "react";
import { useClientResources } from "../resources/useClientResources";
import { messageMediaItems } from "../resources/resourceDecoding";
import { ChatMessageImage } from "./ChatMessageImage";
import { buildChatImageHistoryKey } from "./chatImageHistory";
import { indexedSessionMedia } from "./chatMedia";
import { DocumentIcon } from "../shared/icons";
import { cx } from "@yinfengwindy/shiori-sdk";

/** A file attachment's pill (without its width cap or interaction), shared with the phone's read-only chat. */
export const chatFileChipClass =
  "inline-flex items-center gap-2.5 rounded-full border border-line-soft bg-surface-soft px-3 py-2 text-[12px] text-ink";

/** Inside a file attachment's pill: the document mark and the file name. */
export function ChatFileChipContent({ name }: { name: string | undefined }) {
  return (
    <>
      <span className="grid h-6 w-6 flex-none place-items-center rounded-full bg-transparent text-ink-faint">
        <DocumentIcon className="h-[13px] w-[13px] stroke-current" />
      </span>
      <span className="truncate font-medium" data-message-read={name?.trim() ? "file" : undefined}>{name ?? "附件不可用"}</span>
    </>
  );
}

type ChatMessageAttachmentsProps = {
  messageKey: string;
  message: { media?: string[] };
  onBeginAttachmentDrag?: (path: string) => void;
  onOpenImagePreview: (historyKey: string) => void;
};

/** Renders media outside the text bubble so attachments retain their own interaction surface. */
export function ChatMessageAttachments({
  messageKey,
  message,
  onBeginAttachmentDrag,
  onOpenImagePreview,
}: ChatMessageAttachmentsProps) {
  const {assetUrl:toFileUrl, mediaInfo, openResource, reportError} = useClientResources();
  const formal = messageMediaItems(message);
  const paths = formal.length ? formal.map(item => ({ index: item.index, reference: item.id })) : indexedSessionMedia(message.media);
  if (!paths.length) return null;

  function handleAttachmentDragStart(event: React.DragEvent<HTMLElement>, path: string): void {
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.effectAllowed = "copy";
    onBeginAttachmentDrag?.(path);
  }

  return (
    <div className="mt-2 grid gap-2" data-message-media="separate">
      {paths.map(({ reference: item, index: mediaIndex }) => (
        (mediaInfo(item)?.kind === "image") ? (
          <button
            key={`${messageKey}:${mediaIndex}`}
            className={cx("block w-fit max-w-full overflow-hidden rounded-md border border-line-soft bg-white/70 p-0 text-left transition hover:bg-white", onBeginAttachmentDrag && "cursor-grab active:cursor-grabbing")}
            type="button"
            draggable={Boolean(onBeginAttachmentDrag)}
            onDragStart={(event) => handleAttachmentDragStart(event, item)}
            onClick={() => onOpenImagePreview(buildChatImageHistoryKey(messageKey, mediaIndex))}
          >
            <ChatMessageImage imagePath={item} />
          </button>
        ) : (
          <a
            key={`${messageKey}:${mediaIndex}`}
            href={toFileUrl(item) || undefined}
            onClick={event => { event.preventDefault(); void openResource(item).catch(error => reportError(String(error))); }}
            target="_blank"
            rel="noreferrer"
            className={cx(chatFileChipClass, "max-w-[280px] transition hover:bg-white", onBeginAttachmentDrag && "cursor-grab active:cursor-grabbing")}
            draggable={Boolean(onBeginAttachmentDrag)}
            onDragStart={(event) => handleAttachmentDragStart(event, item)}
          >
            <ChatFileChipContent name={mediaInfo(item)?.name} />
          </a>
        )
      ))}
    </div>
  );
}
