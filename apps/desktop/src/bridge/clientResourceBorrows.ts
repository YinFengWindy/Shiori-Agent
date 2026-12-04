import { randomUUID } from "node:crypto";
import type { DesktopBridgeClient } from "./bridgeClient.js";
import { matchesClientSchema, type ClientLocalBorrow, type ResourceBorrowLocalRequest, type ResourceReleaseLocalRequest } from "./clientResources.generated.js";

// The private acquisition sequence belongs to this main process, including bridge replacements.
let nextLeaseSequence = 0;
type Borrow = { id: string; epoch: string; releasing: boolean; pendingRelease?: Promise<void> };
type ResourceBridge = Pick<DesktopBridgeClient, "invoke" | "getConnectionIdentity"> & {
  on(event: "event", listener: (event: { method: string }) => void): unknown;
};

/** Main-only copy leases: failed acknowledgements are cleaned up without repeating the copy. */
export class DesktopClientResourceBorrows {
  private readonly leases = new Map<string, Borrow>();

  constructor(private readonly bridge: ResourceBridge, private readonly reportError: (error: unknown) => void) {
    bridge.on("event", this.onEvent);
  }

  private readonly onEvent = (event: { method: string }) => {
    if (event.method === "bridge.ready") void this.reconcile();
  };

  /** Reconcile only cleanup work; accepted acquisitions and local copies are never replayed. */
  async reconcile() {
    const current = this.bridge.getConnectionIdentity();
    if (!current) return;
    const work: Promise<void>[] = [];
    for (const lease of this.leases.values()) {
      if (lease.epoch !== current.epoch) this.leases.delete(lease.id);
      else if (lease.releasing) work.push(this.release(lease));
    }
    await Promise.all(work);
  }

  private release(lease: Borrow): Promise<void> {
    if (!this.leases.has(lease.id)) return Promise.resolve();
    if (lease.pendingRelease) return lease.pendingRelease;
    const current = this.bridge.getConnectionIdentity();
    if (!current) return Promise.resolve();
    if (current.epoch !== lease.epoch) { this.leases.delete(lease.id); return Promise.resolve(); }
    lease.pendingRelease = (async () => {
      try {
        const payload: ResourceReleaseLocalRequest = { lease_id: lease.id, expected_epoch: lease.epoch };
        const response = await this.bridge.invoke({ method: "resources.releaseLocal", payload });
        if (response.error) throw new Error(response.error.message);
        if (!matchesClientSchema("ClientLocalBorrowReleased", response.payload)) throw new Error("资源释放响应格式无效");
        this.leases.delete(lease.id);
      } catch (error) {
        // Saving already succeeded or failed independently. Cleanup stays pending for ready.
        this.reportError(error);
      } finally { lease.pendingRelease = undefined; }
    })();
    return lease.pendingRelease;
  }

  /** The caller must release after the actual file read/write finishes, including failure. */
  async borrow(ref: string) {
    const identity = this.bridge.getConnectionIdentity();
    if (!identity) throw new Error("资源连接已中断");
    for (const lease of this.leases.values()) if (lease.epoch !== identity.epoch) this.leases.delete(lease.id);
    if (this.leases.size >= 64) throw new Error("本地资源仍在使用或等待清理，请连接后重试");
    if (nextLeaseSequence >= Number.MAX_SAFE_INTEGER) throw new Error("本地资源租约序号已耗尽");
    const lease: Borrow = { id: `${++nextLeaseSequence}:${randomUUID()}`, epoch: identity.epoch, releasing: false };
    this.leases.set(lease.id, lease);
    try {
      const payload: ResourceBorrowLocalRequest = { ref, expected_epoch: lease.epoch, lease_id: lease.id };
      const response = await this.bridge.invoke({ method: "resources.borrowLocal", payload });
      if (response.error) throw new Error(response.error.message);
      if (!isBorrow(response.payload) || response.payload.lease_id !== lease.id) throw new Error("资源借用响应格式无效");
      const current = this.bridge.getConnectionIdentity();
      if (current && current.epoch !== lease.epoch) throw new Error("资源后端已改变");
      return { resource: response.payload.resource, release: async () => {
        lease.releasing = true;
        await this.release(lease);
      } };
    } catch (error) {
      // The acquisition may have succeeded before its ACK was lost. Our original ID can retire it.
      lease.releasing = true;
      await this.release(lease);
      throw error;
    }
  }
}

function isBorrow(value: unknown): value is ClientLocalBorrow { return matchesClientSchema("ClientLocalBorrow", value); }
