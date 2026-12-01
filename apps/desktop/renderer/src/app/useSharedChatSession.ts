import { useMemo, useEffect } from "react";
import { useLatestRef, type SessionPayload } from "@yinfengwindy/shiori-sdk";
import { createChatSession } from "../../../../client/src/session/createChatSession";
import { createChatTransport } from "../../../../client/src/session/protocolAdapter";
import type { DesktopSessionStateArgs } from "./desktopSessionTypes";
import type { createDesktopSessionCache } from "./desktopSessionCache";
import type { createDesktopSessionSnapshot } from "./desktopSessionSnapshot";
import type { useDesktopChatTurns } from "./useDesktopChatTurns";
import { parseOpenedSessionPayload } from "./desktopSessionProtocol";
import { parseSessionSummary } from "./sessionMessagePagination";
import { settleOperationDraft } from "../../../../client/src/session/settleOperationDraft";

class DesktopChatTransportError extends Error {
  constructor(message: string, readonly uncertain: boolean) { super(message); }
}
class DesktopChatIdentity {
  private current: string | undefined;
  private previous: string | undefined;
  private generation = 0;
  constructor(private request: () => Promise<Record<string, unknown>>, private changed: () => void) {}
  scope(): string | Promise<string> { return this.current ?? this.identify(); }
  async identify(): Promise<string> {
    const version = this.generation;
    const result = await this.request();
    if (version !== this.generation) throw new Error("实例连接已改变");
    if (typeof result.instance_id !== "string" || !result.instance_id) throw new Error("实例身份尚未就绪");
    this.current = `${result.instance_id}:local`;
    if (this.previous && this.previous !== this.current) this.changed();
    this.previous = this.current;
    return this.current;
  }
  reset() { this.generation++; this.current = undefined; }
}
type Args = DesktopSessionStateArgs & ReturnType<typeof createDesktopSessionCache>
  & ReturnType<typeof createDesktopSessionSnapshot> & ReturnType<typeof useDesktopChatTurns>;

/** Adapt trusted desktop transport and shell state to the same owner used by Web. */
export function useSharedChatSession(args: Args) {
  const latest = useLatestRef(args);
  const owner = useMemo(() => {
    async function request(method: string, payload: Record<string, unknown>) {
      const response = await window.miraDesktop.invoke({ method, payload });
      if (response.error) throw new DesktopChatTransportError(response.error.message,
        !["invalid_request", "chat_busy", "unauthorized", "forbidden"].includes(response.error.code));
      return response.payload;
    }
    const identity = new DesktopChatIdentity(() => request("remote.status", {}), () => {
      latest.current.retainCachedRoleSessions([]);
      latest.current.updateCommittedActiveSession(() => null);
    });
    const shared = createChatSession<SessionPayload>(createChatTransport({
      request,
      scope: () => identity.scope(),
      session: payload => { const session = parseOpenedSessionPayload(payload); if (!session) throw new Error("会话同步响应无效"); return session; },
      message: message => message,
      summary: payload => parseSessionSummary(payload.session) ?? undefined,
      uncertain: error => !(error instanceof DesktopChatTransportError) || error.uncertain,
    }), {
      read: roleId => latest.current.activeRoleIdRef.current === roleId ? latest.current.activeSessionRef.current : latest.current.readCachedRoleSession(roleId),
      write: (roleId, session) => {
        const current = latest.current;
        current.cacheRoleSession(roleId, session);
        if (current.activeRoleIdRef.current === roleId) current.updateCommittedActiveSession(() => session);
      },
      activeRole: () => latest.current.activeRoleIdRef.current,
      turn: (roleId, value) => {
        const current = latest.current, key = `role:${roleId}`;
        if (value) {
          current.adoptChatTurn(key, roleId, value.turnId);
          if (value.cancelling) current.markSessionCancelling(key, roleId);
          else current.clearSessionCancelling(key);
        } else {
          current.clearSessionSending(key); current.clearSessionCancelling(key);
        }
      },
      report: message => latest.current.reportSendFailure({ message }),
      invalidateSessions: () => latest.current.retainCachedRoleSessions([]),
      accepted: operation => settleOperationDraft(`role:${operation.roleId}`, operation),
    }, window.localStorage);
    return { ...shared, initialize: () => identity.identify(), reset: () => { identity.reset(); shared.reset(); } };
  }, [latest]);
  useEffect(() => { void owner.initialize().catch(() => undefined); return () => owner.reset(); }, [owner]);
  return owner;
}
