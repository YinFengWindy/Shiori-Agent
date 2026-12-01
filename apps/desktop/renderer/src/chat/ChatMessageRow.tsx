import React, { type ComponentProps } from "react";
import { ChatMessageRow as SharedMessageRow } from "../../../../client/src/chat/ChatMessageRow";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { desktopClientHost } from "../client/desktopClientHost";
export type { ChatMessageRowProps } from "../../../../client/src/chat/ChatMessageRow";

/** Standalone desktop row callers retain their local resource adapter. */
export function ChatMessageRow(props: ComponentProps<typeof SharedMessageRow>) {
  return <ClientHostProvider host={desktopClientHost}><SharedMessageRow {...props} /></ClientHostProvider>;
}
