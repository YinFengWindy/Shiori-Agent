import { desktopResources, identifyDesktopResources } from "../client/desktopClientHost";
import { useMemo, useEffect } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { createClientSessionStore } from "../../../../client/src/session/clientSessionStore";
import { settleOperationDraft } from "../../../../client/src/session/settleOperationDraft";
import type { ChatSendFailure } from "../chat/chatSendFailure";
import type { ClientRequest } from "../../../../client/src/api/clientApi";
import { invokeBridgePayload } from "../shared/bridgeInvoke";
import { isRecord } from "../shared/isRecord";

/** Binds the shared business owner to the trusted desktop connection and draft namespace. */
export function useSharedChatSession({ request, reportSendFailure }: { request: ClientRequest; reportSendFailure: (failure: ChatSendFailure) => void }) {
  const report = useLatestRef(reportSendFailure);
  const store = useMemo(() => createClientSessionStore({
    request,
    scope: async () => {
      const status = await invokeBridgePayload(window.miraDesktop.invoke, "remote.status", {});
      if (!isRecord(status) || typeof status.instance_id !== "string" || !status.instance_id) throw new Error("实例身份尚未就绪");
      const scope = `${status.instance_id}:local`;
      identifyDesktopResources(scope);
      return scope;
    },
    storage: window.localStorage,
    onMedia: desktopResources.register,
    onError: (message, _roleId, failure) => report.current({ ...failure, message }),
    onAccepted: operation => settleOperationDraft(`role:${operation.roleId}`, operation),
  }), [report, request]);
  useEffect(() => () => store.disconnect(), [store]);
  return store;
}
