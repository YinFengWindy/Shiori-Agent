import type { BridgeEvent } from "@yinfengwindy/shiori-sdk/contract";
import type { NotificationHead, NotificationSnapshot } from "../bridge/clientResources.generated.js";
import type { NotificationDestination } from "./contract.js";
import type { NotificationFeed } from "./feed.js";
import { scanRole, submitRole, type ToastHost } from "./groups.js";
import type { NotificationCheckpoint, NotificationStore } from "./store.js";

/** Dependencies owned by main, never supplied by a renderer or a notification URI. */
export type MessageNotificationHost = {
  feed: NotificationFeed;
  store: Pick<NotificationStore, "load" | "save">;
  toasts: ToastHost;
  isViewing(roleId: string, sessionKey: string): boolean;
  openChat(destination: NotificationDestination): void;
  unavailable(): void;
  onError(error: unknown): void;
};

function sameHeads(before: NotificationHead[], after: NotificationHead[]) {
  return before.length === after.length && after.every(head => before.some(old =>
    head.session_key === old.session_key && head.generation === old.generation && head.head_seq === old.head_seq
    && head.read_through_seq === old.read_through_seq && head.revision === old.revision));
}

/** Serialized, level-triggered pulls: events are only wakeups, never notification content. */
export class DesktopMessageNotifications {
  private state: NotificationCheckpoint | null = null;
  private ready = false;
  private disposed = false;
  private dirty = false;
  private revalidate = false;
  private running: Promise<void> | null = null;
  private click: string | null = null;

  constructor(private readonly host: MessageNotificationHost) {}

  /** A reconnect reprojects saved active IDs even when all sequence numbers match. */
  handleEvent(event: Pick<BridgeEvent, "method">) {
    switch (event.method) {
      case "bridge.ready":
        this.ready = true;
        return this.wake(true);
      case "roles.updated":
        return this.wake(true);
      case "notifications.changed":
      case "session.updated":
      case "chat.message":
        return this.wake();
    }
  }

  /** A cold-start token waits for the authenticated connection and its first sync. */
  activate(token: string) {
    if (this.state && !this.state.toasts.some(toast => toast.token === token)) return;
    this.click = token;
    return this.wake();
  }

  /** Do not start a backend just to poll it, or submit a page obtained before disconnect. */
  disconnect() {
    this.ready = false;
    this.dirty = true;
  }

  /** Heartbeat and resume also repair dropped invalidations. */
  wake(revalidate = false) {
    if (!this.ready || this.disposed) return;
    this.dirty = true;
    this.revalidate ||= revalidate;
    this.running ??= Promise.resolve().then(() => this.drain());
    return this.running;
  }

  /** Stop scheduling; submitted Windows toasts deliberately outlive the desktop process. */
  dispose() {
    this.disposed = true;
  }

  private readonly current = () => this.ready && !this.disposed && !this.dirty;

  private async drain() {
    try {
      while (this.dirty && this.ready && !this.disposed) {
        this.dirty = false;
        const force = this.revalidate;
        this.revalidate = false;
        try {
          this.state ??= this.host.store.load();
          const snapshot = await this.host.feed.sync();
          if (!this.ready || this.disposed) return;
          if (this.click) await this.resolveClick(snapshot, this.click);
          if (!this.state || this.state.snapshot.instance_id !== snapshot.instance_id) {
            // Enrollment is one atomic snapshot, even if a change raced its response.
            if (this.state) {
              const { toasts, submitting } = this.state;
              for (const roleId of new Set([...toasts.map(toast => toast.roleId), ...submitting])) {
                await this.host.toasts.remove({ instanceId: this.state.snapshot.instance_id, roleId });
              }
            }
            this.commit({ snapshot, toasts: [], submitting: [] });
            continue;
          }
          const roles = new Set([...this.state.snapshot.sessions, ...snapshot.sessions].map(head => head.role_id));
          for (const role of this.state.submitting) roles.add(role);
          for (const roleId of roles) {
            if (!this.current()) break;
            try {
              await this.reconcileRole(this.state, snapshot, roleId, force);
            } catch (error) {
              // Failure in one role must not advance it or starve an unrelated role.
              this.revalidate = true;
              this.host.onError(error);
            }
          }
          if (this.dirty) this.revalidate ||= force;
        } catch (error) {
          this.revalidate = true;
          this.host.onError(error);
        }
      }
    } finally {
      this.running = null;
    }
  }

  private async resolveClick(snapshot: NotificationSnapshot, token: string) {
    const toast = this.state?.toasts.find(saved => saved.token === token);
    const target = toast?.messages.at(-1);
    if (!toast || !target) {
      this.click = null;
      return;
    }
    const instanceId = snapshot.instance_id;
    const { roleId } = toast;
    const { sessionKey, generation, messageId } = target;
    const head = this.state?.snapshot.instance_id === instanceId && snapshot.sessions.find(row =>
      row.role_id === roleId && row.session_key === sessionKey && row.generation === generation);
    // A click can itself remove the toast from Action Center. Validate the message, not OS presence.
    const page = head && await this.host.feed.page(head, head.head_seq, [messageId]);
    if (!this.current() || token !== this.click) return;
    if (head && page && page.active.some(row => row.message_id === messageId
      && row.seq > Math.max(head.read_through_seq, page.read_through_seq))) {
      this.host.openChat({ instanceId, roleId, sessionKey, generation, messageId });
    } else {
      this.host.unavailable();
    }
    this.click = null;
  }

  private async reconcileRole(state: NotificationCheckpoint, snapshot: NotificationSnapshot, roleId: string, force: boolean) {
    const heads = snapshot.sessions.filter(head => head.role_id === roleId);
    const previous = state.snapshot.sessions.filter(head => head.role_id === roleId);
    const toast = state.toasts.find(saved => saved.roleId === roleId);
    const unchanged = sameHeads(previous, heads);
    const interrupted = state.submitting.includes(roleId);
    if (unchanged && !interrupted && !(force && toast)) return;
    const rows = await scanRole(this.host.feed, heads, previous, toast, this.current);
    if (!rows || !this.current()) return;
    // Only new arrivals can be suppressed. A viewing lease is never evidence of a read.
    const visible = (key: string) => this.host.isViewing(roleId, key);
    const arrivals = rows.arrivals.filter(row => !visible(row.target.sessionKey));
    const next = await submitRole(this.host.toasts, { instanceId: snapshot.instance_id, roleId }, toast,
      { retained: rows.retained, arrivals }, () => this.current() && !arrivals.some(row => visible(row.target.sessionKey)), {
        interrupted,
        beforeShow: () => {
          if (!interrupted) this.commit({ ...state, submitting: [...state.submitting, roleId] });
        },
      });
    if (next === undefined) {
      // Visibility or scope changed while resolving artwork or starting WinRT.
      // Pull again instead of saving a submission that did not happen.
      this.dirty = true;
      return;
    }
    if (unchanged && next === toast) return;
    const sessions = state.snapshot.sessions.filter(head => head.role_id !== roleId).concat(heads);
    const toasts = state.toasts.filter(saved => saved.roleId !== roleId);
    if (next) toasts.push(next);
    const submitting = state.submitting.filter(role => role !== roleId);
    this.commit({ snapshot: { instance_id: snapshot.instance_id, sessions }, toasts, submitting });
  }

  private commit(next: NotificationCheckpoint) {
    this.host.store.save(next);
    this.state = next;
  }
}
