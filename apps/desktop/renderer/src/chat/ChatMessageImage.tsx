import React, { type ComponentProps } from "react";
import { ChatMessageImage as SharedComponent } from "../../../../client/src/chat/ChatMessageImage";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { desktopClientHost } from "../client/desktopClientHost";

/** Standalone desktop consumers retain their trusted device adapter. */
export const ChatMessageImage = React.memo(function ChatMessageImage(props: ComponentProps<typeof SharedComponent>) {
  return <ClientHostProvider host={desktopClientHost}><SharedComponent {...props} /></ClientHostProvider>;
});
