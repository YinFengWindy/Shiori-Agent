import type { ChatSession } from "../shared/types";
import { mergeSessionMessage, getSessionPaginationState } from "../app/sessionMessagePagination";
import type { ChatState, ChatTransport, SessionSnapshot } from "./types";
import { getChatMessageMatchStrength } from "../chat/chatMessageMatching";

/** A stale revision requires one navigator-owned reconciliation, never an internal retry loop. */
export type AroundReadResult = "loaded" | "stale" | "unavailable" | "superseded";

/** Owns role generations, authoritative refresh and history-page invalidation. */
export function createChatSessionReads<S extends ChatSession>(transport: ChatTransport<S>, state: ChatState<S>) {
  const generations = new Map<string, number>();
  const snapshots = new Map<string, SessionSnapshot<S>>();
  const loading = new Set<string>();
  const refreshes = new Map<string, Promise<S | null>>();
  const dirty = new Set<string>();
  const scheduled = new Map<string, ReturnType<typeof setTimeout>>();
  let epoch = "";
  let lifetime = 0;
  let afterSync: ((roleId: string) => Promise<void>) | undefined;
  let acceptSnapshot: ((snapshot: SessionSnapshot<S>) => boolean) | undefined;
  function invalidate(roleId: string) { generations.set(roleId, (generations.get(roleId) ?? 0) + 1); }
  async function sync(roleId: string): Promise<S | null> {
    if (refreshes.has(roleId)) { dirty.add(roleId); return refreshes.get(roleId)!; }
    const queued = scheduled.get(roleId);
    if (queued !== undefined) { clearTimeout(queued); scheduled.delete(roleId); }
    const life = lifetime, recovery = state.beginRead(roleId);
    let reading = false, readGeneration = generations.get(roleId);
    const work = (async () => {
      let session: S;
      let checkedWatermark = false, passes = 0;
      do {
        dirty.delete(roleId);
        invalidate(roleId);
        const generation = generations.get(roleId);
        readGeneration = generation;
        reading = true;
        const snapshot = await transport.sync(roleId);
        if (life !== lifetime || generation !== generations.get(roleId)) return null;
        if (acceptSnapshot && !acceptSnapshot(snapshot)) return null;
        reading = false;
        const restarted = Boolean(epoch && epoch !== snapshot.epoch);
        if (restarted) {
          snapshots.clear();
          generations.clear();
          state.invalidateSessions?.();
        }
        epoch = snapshot.epoch;
        snapshots.set(roleId, snapshot);
        session = snapshot.session;
        const current = restarted ? null : state.read(roleId);
        const turnId = snapshot.activeTurn?.turnId;
        // Persisted rows are replaced, so old pages cannot resurrect undone rows.
        // Only an unfinished reply still owned by this running turn can survive.
        const transient = turnId
          ? current?.messages.filter(message => message.role === "assistant" && !message.id && message.seq == null
            && message.streaming && message.metadata?.turn_id === turnId
            && !session.messages.some(persisted => getChatMessageMatchStrength(message, persisted) > 0)) ?? [] : [];
        if (transient.length) session = { ...session, messages: [...session.messages, ...transient] };
        state.write(roleId, session);
        state.turn(roleId, snapshot.activeTurn);
        // Check an overlapping snapshot once. Registered durable events keep the
        // role dirty; continuous token traffic must not cause a busy refresh loop.
        if (!checkedWatermark && snapshot.watermark !== undefined && snapshot.observedWatermark !== snapshot.watermark) dirty.add(roleId);
        checkedWatermark = true;
        await afterSync?.(roleId);
        if (life !== lifetime) return null;
      } while (dirty.has(roleId) && ++passes < 2);
      recovery.recovered();
      return state.read(roleId) ?? session;
    })().catch((error: unknown) => {
      if (life === lifetime && readGeneration === generations.get(roleId)) {
        if (reading) recovery.failed(error);
        else state.report(error instanceof Error ? error.message : String(error), roleId, error);
      }
      return null;
    }).finally(() => {
      if (refreshes.get(roleId) !== work) return;
      refreshes.delete(roleId);
      // A persisted update can arrive during the final bounded read. Keep it
      // scheduled after a cooldown; token-only events never mark a read dirty.
      if (life === lifetime && dirty.has(roleId) && !scheduled.has(roleId)) {
        scheduled.set(roleId, setTimeout(() => { scheduled.delete(roleId); void sync(roleId); }, 100));
      }
    });
    refreshes.set(roleId, work);
    return work;
  }
  async function loadOlder(roleId: string): Promise<boolean> {
    const current = state.read(roleId), page = current?.pagination;
    if (!current || !page?.has_more || page.next_before_seq == null || loading.has(roleId)) return false;
    const life = lifetime, generation = generations.get(roleId) ?? 0, recovery = state.beginRead(roleId);
    loading.add(roleId);
    try {
      const result = await transport.page(roleId, page.next_before_seq, page.limit);
      if (life !== lifetime || generation !== (generations.get(roleId) ?? 0)) return false;
      if (snapshots.get(roleId)?.revision !== result.revision) { await sync(roleId); return false; }
      const latest = state.read(roleId);
      if (!latest || latest.key !== current.key) return false;
      const messages = result.page.messages.reduce((rows, item) => mergeSessionMessage(rows, item), latest.messages);
      state.write(roleId, { ...latest, messages, pagination: getSessionPaginationState(result.page) });
      recovery.recovered();
      return true;
    } catch (error) { if (life === lifetime && generation === (generations.get(roleId) ?? 0)) recovery.failed(error); return false; }
    finally { if (life === lifetime) loading.delete(roleId); }
  }
  async function loadAround(roleId: string, messageId: string): Promise<AroundReadResult> {
    const before = snapshots.get(roleId), session = state.read(roleId);
    if (!before || !session) return "stale";
    const life = lifetime, generation = generations.get(roleId) ?? 0, recovery = state.beginRead(roleId);
    try {
      const result = await transport.around(roleId, messageId);
      if (life !== lifetime || generation !== (generations.get(roleId) ?? 0)) return "superseded";
      const snapshot = snapshots.get(roleId), latest = state.read(roleId);
      if (!latest || latest.key !== session.key) return "superseded";
      if (snapshot?.revision !== result.revision || snapshot.epoch !== result.epoch) return "stale";
      const messages = result.around.messages.reduce((rows, message) => mergeSessionMessage(rows, message), latest.messages);
      state.write(roleId, { ...latest, messages });
      recovery.recovered();
      return "loaded";
    } catch (failure) {
      if (life !== lifetime || generation !== (generations.get(roleId) ?? 0)) return "superseded";
      recovery.failed(failure); return "unavailable";
    }
  }
  return {
    sync, loadOlder, loadAround, invalidate,
    snapshot: (roleId: string): Readonly<SessionSnapshot<S>> | undefined => snapshots.get(roleId),
    syncing: (roleId: string) => refreshes.has(roleId),
    onSync: (callback: (roleId: string) => Promise<void>) => { afterSync = callback; },
    onSnapshot: (callback: (snapshot: SessionSnapshot<S>) => boolean) => { acceptSnapshot = callback; },
    reset: () => {
      lifetime++; snapshots.clear(); generations.clear(); loading.clear(); dirty.clear(); refreshes.clear(); epoch = "";
      for (const timer of scheduled.values()) clearTimeout(timer);
      scheduled.clear();
    },
  };
}
