import { desktopResources } from "../client/desktopClientHost";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useLatestRef, type PluginChatImageActionProps } from "@yinfengwindy/shiori-sdk";
import type { ClientChatImageEntry } from "../../../../client/src/chat/chatImageHistory";
import { PluginChatImageActions } from "./PluginChatImageActions";

/** Mounts plugin-authored image actions, removing them when their plugin becomes unavailable. */
export function DesktopPluginChatImageActions(props: Omit<PluginChatImageActionProps, "client" | "target"> & { target: ClientChatImageEntry & { sessionKey: string } }) {
  useSyncExternalStore(desktopResources.subscribe, desktopResources.getSnapshot, desktopResources.getSnapshot);
  const [resolved, setResolved] = useState<{ key: string; path: string } | null>(null);
  const report = useLatestRef(props.onError);
  const ref = props.target.resourceId;
  const key = JSON.stringify([desktopResources.generation, ref, desktopResources.get(ref)?.version]);
  useEffect(() => {
    let current = true;
    void window.miraDesktop.clientFiles.pluginImage(ref).then(path => { if (current) setResolved({ key, path }); })
      .catch(error => { if (current) report.current(String(error)); });
    return () => { current = false; };
  }, [ref, key, report]);
  if (!resolved || resolved.key !== key) return null;
  const target = { historyKey: props.target.historyKey, messageId: props.target.messageId, mediaIndex: props.target.mediaIndex,
    timestamp: props.target.timestamp, sessionKey: props.target.sessionKey, path: resolved.path };
  return <PluginChatImageActions {...props} target={target} />;
}
