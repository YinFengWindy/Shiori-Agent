import type { ClientAroundResult } from "../api/responses.generated";
import type { SessionMessage, SessionMessagePage, SessionPayload } from "@yinfengwindy/shiori-sdk";
import type { ChatSendRequest, ChatSession } from "../shared/types";

/** A backend snapshot is authoritative for persisted rows and current task state. */
export type SessionSnapshot<S extends ChatSession> = {
  session: S; revision: number; epoch: string;
  activeTurn: { turnId: string; cancelling: boolean } | null;
  watermark?: number; observedWatermark?: number; connectionId?: string;
};
/** Identity and payload retained until a submitted operation is reconciled. */
export type PendingOperation = {
  roleId: string; operationId: string; turnId: string; messageId: string;
  request: ChatSendRequest;
  /** Local editor ownership, never sent to the backend or inferred from payload equality. */
  draftSubmissionId?: string;
};
/** Transport-neutral receipt, including a message removed after acceptance. */
export type OperationReceipt = {
  found: boolean; status: string; turnId: string; message: SessionMessage | null;
  summary?: Partial<Pick<SessionPayload, "created_at" | "updated_at" | "metadata" | "last_consolidated">>;
};
/** Only chat business actions cross this interface; adapters own wire differences. */
export type ChatTransport<S extends ChatSession> = {
  scope(): string | Promise<string>;
  sync(roleId: string): Promise<SessionSnapshot<S>>;
  around(roleId: string, messageId: string): Promise<ClientAroundResult>;
  page(roleId: string, before: number, limit: number): Promise<{ page: SessionMessagePage; revision: number }>;
  send(operation: PendingOperation): Promise<OperationReceipt>;
  operation(operation: PendingOperation): Promise<OperationReceipt>;
  cancel(roleId: string, turnId: string): Promise<OperationReceipt>;
  uncertain(error: unknown): boolean;
};
/** State belongs to the shared store; the algorithms do not retain a second copy. */
export type ChatState<S extends ChatSession> = {
  read(roleId: string): S | null;
  write(roleId: string, session: S): void;
  activeRole(): string;
  roleIds(): string[];
  activeTurn(roleId: string): { turnId: string; cancelling: boolean } | undefined;
  turn(roleId: string, value: { turnId: string; cancelling: boolean } | null): void;
  report(message: string, roleId?: string, failure?: unknown): void;
  /** A successful read may settle only the read failure that preceded it. */
  beginRead(roleId: string): { failed(error: unknown): void; recovered(): void };
  invalidateSessions?(): void;
  accepted?(operation: PendingOperation): void;
};
/** Public and trusted local events share a business envelope. */
export type ChatEvent = {
  method: string; payload: Record<string, unknown>;
  epoch?: string; watermark?: number; connection_id?: string;
};
