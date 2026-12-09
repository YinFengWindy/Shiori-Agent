import { useMemo } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ClientHost } from "../platform/ClientHost";
import type { WebClient } from "./useWebClient";
import { androidRequest, hasAndroidHost } from "../android/nativeBridge";

/** Browser file delivery stays separate from routes and shared overlay interactions. */
export function useWebClientHost(client: WebClient, scope: string, roleId: string) {
  const latest = useLatestRef({ scope, roleId, client });
  return useMemo<ClientHost>(() => ({
    draftScope: scope, enterToSend: false,
    assetUrl: client.media.url, mediaInfo: client.media.get,
    subscribeResources: client.media.subscribe, resourceSnapshot: client.media.getSnapshot,
    registerAttachment: client.media.registerAttachment, ...client.files,
    isAuthorized: () => latest.current.scope === scope && latest.current.client.status !== "pairing",
    refreshMedia: async references => {
      const generation = client.media.generation;
      const refs = references?.map(ref => client.media.get(ref)?.id).filter((id): id is string => Boolean(id)) ?? client.media.ids();
      for (let offset = 0; offset < refs.length; offset += 32) {
        const result = await client.services.request("resources.describe", { refs: refs.slice(offset, offset + 32) });
        if (generation !== client.media.generation) return;
        result.resources.forEach(client.media.register);
      }
    },
    openExternal: async url => { if (hasAndroidHost()) await androidRequest("openExternal", { url }); else window.open(url, "_blank", "noopener,noreferrer"); },
    reportError: message => client.services.sessions.report(message, latest.current.roleId),
  }), [client.media, client.files, client.services, latest, scope]);
}
