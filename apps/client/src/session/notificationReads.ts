import type { SessionMessage } from "@yinfengwindy/shiori-sdk";
import { ClientApiError, type ClientRequest } from "../api/clientApi";
import type { ClientRequestMap } from "../api/requests.generated";
import { isRecord } from "../shared/isRecord";

type Read = ClientRequestMap["notifications.read"] & { seq: number };

function isRead(value: unknown): value is Read {
  return isRecord(value) && typeof value.role_id === "string" && value.session_key === `role:${value.role_id}`
    && typeof value.message_id === "string" && typeof value.timestamp === "string"
    && typeof value.seq === "number" && Number.isSafeInteger(value.seq) && value.seq >= 0;
}

/** One durable, content-free read receipt per conversation. A new login never flushes another grant. */
export function createNotificationReads(storage: Storage, request: ClientRequest, report: (error: string) => void) {
  let scope = "", connected = false, epoch = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const pending = new Map<string, Read>();
  const seen = new Map<string, Read>();
  const sending = new Set<string>();
  const key = () => `shiori.pending-notification-reads:${encodeURIComponent(scope)}`;
  function persist() {
    try {
      if (pending.size) storage.setItem(key(), JSON.stringify([...pending.values()]));
      else storage.removeItem(key());
    } catch { report("无法保存已读进度，请检查本地存储空间"); }
  }
  function flush() {
    if (!connected) return;
    for (const [roleId, read] of pending) {
      if (sending.has(roleId)) continue;
      sending.add(roleId);
      const generation = epoch;
      const { role_id, session_key, message_id, timestamp } = read;
      void request("notifications.read", { role_id, session_key, message_id, timestamp }).then(result => {
        if (generation !== epoch || pending.get(roleId) !== read) return;
        if (result.role_id !== roleId || result.session_key !== session_key || result.read_through_seq < read.seq) {
          throw new Error("已读进度与当前会话不匹配");
        }
        pending.delete(roleId);
        persist();
      }).catch(error => {
        if (generation !== epoch || pending.get(roleId) !== read) return;
        // Deleted or rewritten rows can no longer be acknowledged. Never retarget an old receipt.
        if (error instanceof ClientApiError && ["invalid_request", "role_not_found"].includes(error.code)) {
          pending.delete(roleId);
          persist();
        } else if (retry === undefined) {
          retry = setTimeout(() => { retry = undefined; flush(); }, 10000);
        }
      }).finally(() => {
        if (generation !== epoch) return;
        sending.delete(roleId);
        if (pending.has(roleId) && pending.get(roleId) !== read) flush();
      });
    }
  }
  function disconnect() {
    connected = false;
    epoch++;
    sending.clear();
    clearTimeout(retry);
    retry = undefined;
  }
  function connect(next: string) {
    if (!next || (connected && scope === next)) return;
    if (scope !== next) {
      disconnect();
      scope = next;
      pending.clear();
      seen.clear();
      try {
        const rows: unknown = JSON.parse(storage.getItem(key()) ?? "[]");
        if (!Array.isArray(rows) || !rows.every(isRead)) throw new Error();
        for (const row of rows) pending.set(row.role_id, row);
      } catch { report("本地已读进度不可用"); }
    }
    connected = true;
    flush();
  }
  function observe(roleId: string, sessionKey: string, message: SessionMessage) {
    if (!scope || !message.id || !message.timestamp || message.streaming || message.role !== "assistant"
      || message.seq === undefined || !Number.isSafeInteger(message.seq) || message.seq < 0 || sessionKey !== `role:${roleId}`) return;
    const previous = seen.get(roleId) ?? pending.get(roleId);
    if (previous && (previous.seq > message.seq || (previous.message_id === message.id && previous.timestamp === message.timestamp))) return;
    const read = { role_id: roleId, session_key: sessionKey, message_id: message.id, timestamp: message.timestamp, seq: message.seq };
    seen.set(roleId, read);
    pending.set(roleId, read);
    persist();
    flush();
  }
  return {
    observe, connect, disconnect,
    forget(roleId: string) { seen.delete(roleId); if (pending.delete(roleId)) persist(); },
    revoke() {
      disconnect();
      pending.clear(); seen.clear();
      if (scope) persist();
      scope = "";
    },
  };
}
