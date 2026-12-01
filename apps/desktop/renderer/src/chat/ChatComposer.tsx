import type { ComponentProps } from "react";
import { ChatComposer as SharedComposer } from "../../../../client/src/chat/ChatComposer";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { desktopClientHost } from "../client/desktopClientHost";
/** Standalone local composer entry retained for desktop callers. */
export function ChatComposer(props: ComponentProps<typeof SharedComposer>) { return <ClientHostProvider host={desktopClientHost}><SharedComposer {...props}/></ClientHostProvider>; }
