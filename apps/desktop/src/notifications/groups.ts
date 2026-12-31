import { createHash, randomBytes } from "node:crypto";
import type { NotificationHead, NotificationItem } from "../bridge/clientResources.generated.js";
import type { NotificationFeed } from "./feed.js";
import type { SavedMessage, SavedToast } from "./store.js";

/** Native identity is independent of the latest message, cursor, process and display name. */
export type ToastGroup = { instanceId: string; roleId: string };

/** No raw media or image URLs are sent to the OS; only a main-resolved avatar can be shown. */
export type ToastContent = {
  title: string;
  body: string;
  avatar: NotificationItem["avatar"];
  token: string;
  quiet: boolean;
};

/** A false result is a dismissed toast, not a permission error or a transport failure. */
export type ToastHost = {
  contains(group: ToastGroup): Promise<boolean>;
  show(group: ToastGroup, content: ToastContent, current: () => boolean): Promise<boolean | undefined>;
  remove(group: ToastGroup): Promise<void>;
};

type Projected = { target: SavedMessage; item: NotificationItem };

function project(head: NotificationHead, item: NotificationItem): Projected {
  return { item, target: {
    sessionKey: head.session_key, generation: head.generation, messageId: item.message_id, seq: item.seq,
  } };
}

/** Rebuild one role in submission order; sequence numbers only order rows inside their session. */
export async function scanRole(
  feed: NotificationFeed, heads: NotificationHead[], previous: NotificationHead[], toast: SavedToast | undefined,
  current: () => boolean,
) {
  const retained = new Map<SavedMessage, Projected>();
  const arrivals: Projected[] = [];
  const saved = toast?.messages ?? [];
  for (const head of heads) {
    const same = (key: string, generation: string) => key === head.session_key && generation === head.generation;
    const cursor = previous.find(old => same(old.session_key, old.generation));
    const active = saved.filter(row => same(row.sessionKey, row.generation) && row.seq > head.read_through_seq);
    let read = head.read_through_seq;
    let after = Math.min(head.head_seq, Math.max(cursor?.head_seq ?? -1, read));
    let ids = active.map(message => message.messageId);
    const incoming: Projected[] = [];
    while (after < head.head_seq || ids.length) {
      if (!current()) return null;
      const page = await feed.page(head, after, ids);
      read = Math.max(read, page.read_through_seq);
      for (const item of page.active) {
        const message = active.find(row => row.messageId === item.message_id);
        if (message) retained.set(message, project(head, item));
      }
      for (const item of page.items) {
        if (!active.some(row => row.messageId === item.message_id)) incoming.push(project(head, item));
      }
      if (incoming.length > 32) incoming.splice(0, incoming.length - 32);
      ids = [];
      after = page.scanned_through;
    }
    // A later page can observe a read made during this very pull.
    for (const row of active) if ((retained.get(row)?.item.seq ?? -1) <= read) retained.delete(row);
    arrivals.push(...incoming.filter(row => row.item.seq > read));
  }
  return { retained: saved.flatMap(row => retained.get(row) ?? []), arrivals };
}

/** Quiet reprojections must not bring back an already dismissed group. */
export async function submitRole(
  host: ToastHost, group: ToastGroup, previous: SavedToast | undefined,
  rows: { retained: Projected[]; arrivals: Projected[] }, current: () => boolean,
  journal: { interrupted: boolean; beforeShow(): void },
) {
  const { arrivals } = rows;
  let { retained } = rows;
  const quiet = !arrivals.length;
  if (retained.length && !quiet && !await host.contains(group)) retained = [];
  const messages = [...retained, ...arrivals].slice(-32);
  const latest = messages.at(-1)?.item;
  if (!latest) {
    if (previous || journal.interrupted) await host.remove(group);
    return null;
  }
  const title = Array.from(latest.role_name).slice(0, 100).join("");
  const preview = latest.preview || ({ cg: "[CG]", image: "[图片]", text: "新消息" })[latest.kind];
  const body = messages.length === 1 ? preview : `[${messages.length} 条消息] ${preview}`;
  const targets = messages.map(row => row.target);
  const fingerprint = createHash("sha256").update(JSON.stringify([
    title, body, targets, latest.avatar?.source_id, latest.avatar?.version, latest.avatar?.availability,
  ])).digest("hex");
  if (quiet && !journal.interrupted && previous?.fingerprint === fingerprint) return previous;
  if (!current()) return undefined;
  const token = randomBytes(16).toString("hex");
  journal.beforeShow();
  const submitted = await host.show(group, { title, body, avatar: latest.avatar, token, quiet }, current);
  if (submitted === undefined) return undefined;
  return submitted ? { roleId: group.roleId, token, messages: targets, fingerprint } : null;
}
