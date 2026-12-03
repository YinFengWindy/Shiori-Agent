import type { ComponentProps } from "react";
import { ChatStatusCore } from "../../../../client/src/chat/ChatStatusCore";
import { useChatAffectionContribution } from "../plugins/affectionUiRegistry";
import { usePluginEnabledState } from "../plugins/usePluginEnabledState";

/** The actual private affection contribution surrounds the shared status presentation. */
export function ChatStatusSidebar(props: Omit<ComponentProps<typeof ChatStatusCore>, "contribution">) {
  const contributed = useChatAffectionContribution();
  const enabled = usePluginEnabledState();
  const Block = contributed && enabled(contributed.pluginId) && props.roleId ? contributed.Component : null;
  return <ChatStatusCore {...props} contribution={Block ? <Block key={props.roleId} roleId={props.roleId} /> : null} />;
}
