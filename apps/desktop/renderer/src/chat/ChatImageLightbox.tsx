import type { ComponentProps } from "react";
import { ChatImageLightbox as SharedLightbox } from "../../../../client/src/chat/ChatImageLightbox";
import { ClientHostProvider } from "../../../../client/src/platform/ClientHost";
import { desktopClientHost } from "../client/desktopClientHost";
/** Local desktop image actions surround the shared viewer. */
export function ChatImageLightbox(props: ComponentProps<typeof SharedLightbox>) { return <ClientHostProvider host={desktopClientHost}><SharedLightbox {...props}/></ClientHostProvider>; }
