import React, { type ComponentProps } from "react";
import { ChatMarkdownContent as SharedComponent } from "../../../../client/src/chat/ChatMarkdownContent";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { desktopClientHost } from "../client/desktopClientHost";

/** Standalone desktop consumers retain their trusted device adapter. */
export const ChatMarkdownContent = React.memo(function ChatMarkdownContent(props: ComponentProps<typeof SharedComponent>) {
  return <ClientHostProvider host={desktopClientHost}><SharedComponent {...props} /></ClientHostProvider>;
});
