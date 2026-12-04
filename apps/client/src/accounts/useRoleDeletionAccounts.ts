import { useEffect, useState } from "react";
import { errorMessage } from "@yinfengwindy/shiori-sdk";
import { useClientApplication } from "../application/ClientApplication";
import { accountSnapshot } from "./accountDraft";
import type { AccountSnapshot } from "@yinfengwindy/shiori-sdk";
/** A deletion consequence read must settle successfully before confirmation. */
export type RoleDeletionAccounts = { accounts: AccountSnapshot[]; error: string; status: "loading" | "ready" | "error" };
const loading: RoleDeletionAccounts = { accounts: [], error: "", status: "loading" };
/** Same public account projection as the workspace, scoped to the role and current connection. */
export function useRoleDeletionAccounts(roleId: string | null) {
  const services = useClientApplication();
  const [loaded, setLoaded] = useState<{ roleId: string; result: RoleDeletionAccounts } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!roleId) { setLoaded(null); return; }
    let current = true, ticket = 0;
    const read = async () => {
      const request = ++ticket;
      setLoaded(null);
      try {
        const result = await services.request("accounts.list", { role_id: roleId });
        if (!current || request !== ticket) return;
        if (result.accounts.some(account => account.role_id !== roleId)) throw new Error("账号角色不匹配");
        setLoaded({ roleId, result: { accounts: result.accounts.map(accountSnapshot), error: "", status: "ready" } });
      } catch (failure) {
        if (current && request === ticket) setLoaded({ roleId, result: { accounts: [], error: errorMessage(failure), status: "error" } });
      }
    };
    const off = services.subscribeEvents(notification => {
      if (notification.type === "revoked" || notification.type === "disconnected") { ticket++; setLoaded(null); }
      else if (notification.type === "resync" || (notification.type === "event" && notification.event.method === "accounts.updated")) void read();
    });
    void read();
    return () => { current = false; ticket++; off(); };
  }, [services, roleId, attempt]);
  return { ...(roleId && loaded?.roleId === roleId ? loaded.result : loading), retry: () => { setLoaded(null); setAttempt(value => value + 1); } };
}
