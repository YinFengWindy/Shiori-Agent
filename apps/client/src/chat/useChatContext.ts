import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { useClientApplication } from "../application/ClientApplication";

/** Select the root context owner; drafts and attachments never enter compaction. */
export function useChatContext(roleId: string, sessionKey: string, ready: boolean, sending: boolean,
  feedback?: (result: { message: string; detail: string; success: boolean }) => void) {
  const { context } = useClientApplication(), cache = context.cache;
  const current = useLatestRef({ roleId, sessionKey });
  const get = () => cache.get(roleId, sessionKey);
  const snapshot = useSyncExternalStore(cache.subscribe, get, get);
  useEffect(() => { if (ready && roleId && sessionKey) return context.activate(roleId, sessionKey); }, [context, roleId, sessionKey, ready]);
  useEffect(() => { if (sending) cache.invalidate({ roleId, sessionKey }); else if (ready) void cache.read(roleId, sessionKey); }, [cache, roleId, sessionKey, ready, sending]);
  const refresh = useCallback(async () => { cache.invalidate({ roleId, sessionKey }); if (ready) await cache.read(roleId, sessionKey); }, [cache, roleId, sessionKey, ready]);
  const unavailable = !ready ? "服务未连接" : !roleId ? "请选择角色" : sending ? "正在回复" : snapshot.action === "unknown" ? snapshot.notice || "本次压缩结果仍未确认" : snapshot.action === "running" ? "正在整理记忆并压缩上下文" : snapshot.status?.busy ? snapshot.status.reason : "";
  const compact = useCallback(async () => {
    if (unavailable) { cache.setNotice(roleId, sessionKey, unavailable); return; }
    const result = await context.compact(roleId, sessionKey);
    if (result && current.current.roleId === roleId && current.current.sessionKey === sessionKey) feedback?.(result);
  }, [context, cache, roleId, sessionKey, unavailable, feedback, current]);
  return { ...snapshot, busy: snapshot.action === "running" || Boolean(snapshot.status?.busy), unavailable, compact, refresh };
}
