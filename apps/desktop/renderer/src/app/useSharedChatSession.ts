import { useMemo, useEffect } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { createClientSessionStore } from "../../../../client/src/session/clientSessionStore";
import { settleOperationDraft } from "../../../../client/src/session/settleOperationDraft";
import type { ChatSendFailure } from "../chat/chatSendFailure";
import { createDesktopClientApi } from "../client/desktopClientApi";
import { invokeBridgePayload } from "../shared/bridgeInvoke";
import { isRecord } from "../shared/isRecord";

/** Binds the shared business owner to the trusted desktop connection and draft namespace. */
export function useSharedChatSession(reportSendFailure: (failure: ChatSendFailure) => void) {
  const report = useLatestRef(reportSendFailure);
  const store = useMemo(() => createClientSessionStore({
    request: createDesktopClientApi().request,
    scope: async () => {
      const status = await invokeBridgePayload(window.miraDesktop.invoke, "remote.status", {});
      if (!isRecord(status) || typeof status.instance_id !== "string" || !status.instance_id) throw new Error("实例身份尚未就绪");
      return `${status.instance_id}:local`;
    },
    storage: window.localStorage,
    onError: (message, _roleId, failure) => report.current({ ...failure, message }),
    onAccepted: operation => settleOperationDraft(`role:${operation.roleId}`, operation),
  }), [report]);
  useEffect(() => () => store.disconnect(), [store]);
  return store;
}
