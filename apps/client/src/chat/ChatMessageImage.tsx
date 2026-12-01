import React from "react";
import { useState } from "react";
import {useClientHost} from "../platform/ClientHost";
import { fitChatMessageImage, type ChatMessageImageSize } from "./chatMessageImageLayout";

type ChatMessageImageProps = {
  imagePath: string;
  /** Largest display size; the desktop chat's when absent. */
  bounds?: ChatMessageImageSize;
};

/** Renders a chat attachment at a bounded size derived from its intrinsic dimensions. */
export function ChatMessageImage({ imagePath, bounds }: ChatMessageImageProps) {
 const {assetUrl:toFileUrl}=useClientHost();
  const [displaySize, setDisplaySize] = useState<ChatMessageImageSize | null>(null);

  return (
    <img
      className="block object-contain"
      src={toFileUrl(imagePath)}
      alt="message attachment"
      style={displaySize ? { width: displaySize.width, height: displaySize.height } : { width: 1, height: 1, visibility: "hidden" }}
      onLoad={(event) => {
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
