import type { ComponentProps } from "react";
import { ChatModelMenu as SharedChatModelMenu } from "../../../../client/src/chat/ChatModelMenu";
import { subscribeChatModelMenuRequests } from "./chatModelMenuRequests";

/** Preserve the desktop send-failure recovery signal around the common menu. */
export function ChatModelMenu(props: Omit<ComponentProps<typeof SharedChatModelMenu>, "subscribeOpenRequests">) {
  return <SharedChatModelMenu {...props} subscribeOpenRequests={subscribeChatModelMenuRequests} />;
}
