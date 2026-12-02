import { useRef } from "react";
import type React from "react";
import { BridgeError, errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientSessionStore } from "../../../../client/src/session/clientSessionStore";
import { mergeSessionMessagesAround, parseSessionMessagesAround } from "./sessionMessagePagination";

type Args = {
  store: ClientSessionStore;
  activeRoleIdRef: React.MutableRefObject<string>;
  reportError: (message: string) => void;
};

type ControllerArgs = Args & {
  invoke: typeof window.miraDesktop.invoke;
  generationRef: React.MutableRefObject<number>;
};

/** Keeps private search positioning on the shared session owner until its common API migration. */
export function createDesktopSessionPaginationController({
  store, activeRoleIdRef, reportError, invoke, generationRef,
}: ControllerArgs) {
  function invalidateSessionPagination(): void { generationRef.current++; }

  async function loadMessagesAround(
    messageId: string,
    expectedSessionKey = store.readSession(activeRoleIdRef.current)?.key ?? "",
  ): Promise<boolean> {
    const normalizedMessageId = messageId.trim();
    if (!normalizedMessageId || !expectedSessionKey) return false;
    const roleId = activeRoleIdRef.current;
    const generation = generationRef.current;
    const scope = store.getSnapshot().scope;
    const isCurrent = () => generationRef.current === generation
      && scope === store.getSnapshot().scope && activeRoleIdRef.current === roleId
      && store.readSession(roleId)?.key === expectedSessionKey;
    try {
      const res = await invoke({
        method: "session.messagesAround",
        payload: { message_id: normalizedMessageId, context: 8 },
      });
      if (res.error) throw new BridgeError(res.error.message, res.error.code, res.error.details);
      const around = parseSessionMessagesAround(res.payload.around);
      if (!around || around.targetMessageId !== normalizedMessageId || around.sessionKey !== expectedSessionKey) {
        throw new Error("历史消息定位响应无效");
      }
      if (!isCurrent()) return false;
      store.updateSession(roleId, current => current?.key === expectedSessionKey
        ? mergeSessionMessagesAround(current, around) : current);
      return true;
    } catch (error) {
      if (isCurrent()) reportError(errorMessage(error, { includeDetail: true }));
      return false;
    }
  }
  return { invalidateSessionPagination, loadMessagesAround };
}

/** Supplies only the shell request generation; cursor pages belong to the shared store. */
export function useDesktopSessionPagination(args: Args) {
  const generationRef = useRef(0);
  // The controller captures the ref for deferred actions and does not read it during render.
  // eslint-disable-next-line react-hooks/refs
  return createDesktopSessionPaginationController({
    ...args, invoke: request => window.miraDesktop.invoke(request), generationRef,
  });
}
