import React from "react";
import { useState } from "react";
import { useChatMediaSource } from "./useChatMediaSource";
import { fitChatMessageImage, type ChatMessageImageSize } from "./chatMessageImageLayout";

type ChatMessageImageProps = {
  imagePath: string;
  /** Largest display size; the desktop chat's when absent. */
  bounds?: ChatMessageImageSize;
};

/** Renders a chat attachment at a bounded size derived from its intrinsic dimensions. */
export function ChatMessageImage({ imagePath, bounds }: ChatMessageImageProps) {
  const source = useChatMediaSource(imagePath);
  const [displaySize, setDisplaySize] = useState<ChatMessageImageSize | null>(null);

  if (source.failed) return <span className="inline-flex items-center gap-2 p-3 text-caption text-ink-muted" role="status">图片暂不可用</span>;

  return (
    <img
      className="block object-contain"
      key={source.attempt}
      src={source.url}
      data-message-read={displaySize ? "image" : undefined}
      onError={source.onError}
      alt="message attachment"
      style={displaySize ? { width: displaySize.width, height: displaySize.height } : { width: 1, height: 1, visibility: "hidden" }}
      onLoad={(event) => {
        source.onLoad();
        const nextSize = fitChatMessageImage({
          width: event.currentTarget.naturalWidth,
          height: event.currentTarget.naturalHeight,
        }, bounds);
        setDisplaySize((currentSize) => (
          currentSize?.width === nextSize.width && currentSize.height === nextSize.height
            ? currentSize
            : nextSize
        ));
      }}
    />
  );
}
