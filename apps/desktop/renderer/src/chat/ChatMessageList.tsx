import React, { type ComponentProps } from "react";
import { ChatMessageList as SharedComponent } from "../../../../client/src/chat/ChatMessageList";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { desktopClientHost } from "../client/desktopClientHost";
export { chatContentTrackMaxWidthPx } from "../../../../client/src/chat/ChatMessageList";

/** Standalone desktop consumers retain their trusted device adapter. */
export const ChatMessageList = React.memo(function ChatMessageList(props: ComponentProps<typeof SharedComponent>) {
  return <ClientHostProvider host={desktopClientHost}><SharedComponent {...props} /></ClientHostProvider>;
});
