import { decodeClientEvent } from "./clientApi";
import type { ClientEvent } from "./clientDecoder";

/** One admitted public stream plus local lifecycle signals; never a wire DTO. */
export type ClientEventNotification =
  | { type: "event"; event: ClientEvent }
  | { type: "resync"; reason: "connection" | "gap" | "snapshot" }
  | { type: "disconnected" }
  | { type: "revoked" };

/** Trusted transport identity shared by all business domains. */
export type ClientConnectionIdentity = Readonly<{ connectionId: string; epoch: string }>;

/** A stable subscription to the current client's admitted events and lifecycle. */
export type SubscribeClientEvents = (listener: (notification: ClientEventNotification) => void) => () => void;

/** Own the single connection-wide cursor formerly embedded in chat reducers. */
export function createClientEvents(options: { receive(event: ClientEvent): void; repairGap(): void }) {
  let connection: ClientConnectionIdentity | undefined;
  let watermark = 0;
  const listeners = new Set<(notification: ClientEventNotification) => void>();
  function notify(notification: ClientEventNotification) {
    for (const listener of listeners) listener(notification);
  }
  const subscribe: SubscribeClientEvents = listener => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  function observeConnection(next: ClientConnectionIdentity) {
    if (!next.connectionId || !next.epoch) return;
    if (connection?.connectionId === next.connectionId && connection.epoch === next.epoch) return;
    connection = { ...next }; watermark = 0;
    notify({ type: "resync", reason: "connection" });
  }
  return {
    subscribe,
    connection: () => connection,
    observeConnection,
    receive(value: unknown): boolean {
      const event = decodeClientEvent(value);
      if (!event || !connection || event.connection_id !== connection.connectionId || event.epoch !== connection.epoch
        || event.watermark <= watermark) return false;
      const gap = event.watermark !== watermark + 1;
      watermark = event.watermark;
      if (gap) {
        options.repairGap();
        notify({ type: "resync", reason: "gap" });
      }
      options.receive(event);
      notify({ type: "event", event });
      return true;
    },
    observeSnapshot(snapshot: { connectionId?: string; epoch: string; watermark?: number }): boolean {
      if (!snapshot.connectionId || !snapshot.epoch) return false;
      if (connection && (snapshot.connectionId !== connection.connectionId || snapshot.epoch !== connection.epoch)) return false;
      if (!connection) observeConnection({ connectionId: snapshot.connectionId, epoch: snapshot.epoch });
      if ((snapshot.watermark ?? 0) > watermark) {
        watermark = snapshot.watermark!;
        // A session snapshot advances the global cursor but contains no settings
        // snapshot, so other domains must reconcile events it may have overtaken.
        notify({ type: "resync", reason: "snapshot" });
      }
      return true;
    },
    disconnect() { connection = undefined; watermark = 0; notify({ type: "disconnected" }); },
    revoke() { connection = undefined; watermark = 0; notify({ type: "revoked" }); },
  };
}
