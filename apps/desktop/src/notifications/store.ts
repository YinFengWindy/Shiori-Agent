import { randomBytes } from "node:crypto";
import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { NotificationSnapshot } from "../bridge/clientResources.generated.js";
import { isSnapshot } from "./feed.js";
import type { NotificationDestination } from "./contract.js";

/** Only compact identities, never the message, avatar, path, resource grant or bridge credentials. */
export type SavedMessage = Omit<NotificationDestination, "instanceId" | "roleId"> & { seq: number };

/** One opaque, revocable activation per currently submitted role group. */
export type SavedToast = { roleId: string; token: string; fingerprint: string; messages: SavedMessage[] };

/** A session head becomes a cursor only after every eligible row through it has been handled. */
export type NotificationCheckpoint = {
  snapshot: NotificationSnapshot;
  toasts: SavedToast[];
  // A crash between WinRT Show and commit can leave an OS group with no saved
  // target. Journal only its role, never a speculative cursor or click token.
  submitting: string[];
};

function validMessage(value: unknown): value is SavedMessage {
  return !!value && typeof value === "object"
    && "sessionKey" in value && typeof value.sessionKey === "string"
    && "generation" in value && typeof value.generation === "string"
    && "messageId" in value && typeof value.messageId === "string" && !!value.messageId.trim()
    && "seq" in value && typeof value.seq === "number" && Number.isSafeInteger(value.seq) && value.seq >= 0;
}

function validToast(value: unknown): value is SavedToast {
  return !!value && typeof value === "object"
    && "roleId" in value && typeof value.roleId === "string"
    && "token" in value && typeof value.token === "string" && /^[a-f0-9]{32}$/.test(value.token)
    && "fingerprint" in value && typeof value.fingerprint === "string"
    && "messages" in value && Array.isArray(value.messages) && value.messages.length > 0
    && value.messages.length <= 32 && value.messages.every(validMessage);
}

function validCheckpoint(value: unknown): value is NotificationCheckpoint {
  if (!value || typeof value !== "object" || !("snapshot" in value) || !isSnapshot(value.snapshot)
    || !("submitting" in value) || !Array.isArray(value.submitting) || !value.submitting.every(id => typeof id === "string")
    || !("toasts" in value) || !Array.isArray(value.toasts) || !value.toasts.every(validToast)) return false;
  const { sessions } = value.snapshot;
  return new Set(value.toasts.map(toast => toast.token)).size === value.toasts.length
    && value.toasts.every(toast => toast.messages.every(message => sessions.some(head =>
      head.role_id === toast.roleId && head.session_key === message.sessionKey
      && head.generation === message.generation && head.head_seq >= message.seq)));
}

/** The single-instance profile lock and serialized pulls give this file exactly one writer. */
export class NotificationStore {
  private readonly file: string;

  constructor(directory: string, appId: string) {
    this.file = join(directory, `${appId}.notifications-v1.json`);
  }

  /** Corruption or access errors must not silently enroll an existing client again. */
  load(): NotificationCheckpoint | null {
    try {
      const value: unknown = JSON.parse(readFileSync(this.file, "utf8"));
      if (!validCheckpoint(value)) throw new Error("Invalid notification checkpoint");
      return value;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }
  }

  /** A crash can replay the last OS submission, but can never persist just its cursor. */
  save(state: NotificationCheckpoint) {
    const temporary = `${this.file}.${randomBytes(8).toString("hex")}.tmp`;
    writeFileSync(temporary, JSON.stringify(state), { flag: "wx", mode: 0o600, encoding: "utf8", flush: true });
    try {
      renameSync(temporary, this.file);
    } catch (error) {
      unlinkSync(temporary);
      throw error;
    }
  }
}
