import { invokeBridgeOrThrow, type BridgeInvoker } from "../bridge/bridgeRequest.js";
import {
  matchesClientSchema, type NotificationHead, type NotificationPage, type NotificationSnapshot,
} from "../bridge/clientResources.generated.js";

/** The main process is a read-only consumer. Only rendered visibility advances shared reads. */
export type NotificationFeed = {
  sync(): Promise<NotificationSnapshot>;
  page(head: NotificationHead, after: number, activeIds: string[]): Promise<NotificationPage>;
};

/** Validate generated models at both the local checkpoint and bridge boundary. */
export function isSnapshot(value: unknown): value is NotificationSnapshot {
  return matchesClientSchema("NotificationSnapshot", value);
}

function isPage(value: unknown): value is NotificationPage {
  return matchesClientSchema("NotificationPage", value);
}

/** Transport errors and invalid snapshots must never look like empty catalogs or pages. */
export function notificationFeed(bridge: BridgeInvoker): NotificationFeed {
  return {
    async sync() {
      const payload = await invokeBridgeOrThrow(bridge, { method: "notifications.sync", payload: {} });
      if (!isSnapshot(payload)) throw new Error("Notification sync failed");
      const { sessions } = payload;
      if (new Set(sessions.map(head => JSON.stringify([head.role_id, head.session_key]))).size !== sessions.length) {
        throw new Error("Ambiguous notification scope");
      }
      return payload;
    },
    async page({ role_id, session_key, generation, head_seq }, after, activeIds) {
      const payload = await invokeBridgeOrThrow(bridge, { method: "notifications.page", payload: {
        role_id, session_key, generation, after_seq: after, through_seq: head_seq, active_ids: activeIds,
      } });
      if (!isPage(payload)) throw new Error("Notification page failed");
      const { scanned_through: scanned, items, active } = payload;
      if (scanned < after || scanned > head_seq || (scanned === after && after < head_seq)
        || items.some((item, index) => item.seq <= (items[index - 1]?.seq ?? after) || item.seq > scanned)
        || active.some(item => !activeIds.includes(item.message_id) || item.seq > head_seq)) {
        throw new Error("Invalid notification page bounds");
      }
      return payload;
    },
  };
}
