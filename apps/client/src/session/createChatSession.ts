import type { ChatSession } from "../shared/types";
import type { ChatState, ChatTransport } from "./types";
import { OperationJournal } from "./operationJournal";
import { createChatOperations } from "./chatOperations";
import { createChatSessionReads } from "./chatSessionReads";
import { createChatSessionEvents } from "./chatSessionEvents";

/** Assemble the same three chat owners for the Windows shell and the Web shell. */
export function createChatSession<S extends ChatSession>(transport: ChatTransport<S>, state: ChatState<S>, storage: Storage) {
  const journal = new OperationJournal(storage);
  const operations = createChatOperations(transport, state, journal);
  const reads = createChatSessionReads(transport, { ...state, turn: operations.turn });
  const events = createChatSessionEvents(state, reads, operations);
  reads.onSnapshot(events.observeSnapshot);
  reads.onSync(async roleId => { await operations.reconcile(roleId); events.flush(roleId); });
  return {
    send: operations.send,
    complete: operations.complete,
    active: operations.active,
    beginTurn: (roleId: string, turnId: string) => operations.turn(roleId, { turnId, cancelling: false }),
    isCurrent: (roleId: string, turnId: string) => operations.active(roleId)?.turnId === turnId,
    cancel: operations.cancel,
    sync: reads.sync, loadOlder: reads.loadOlder, receive: events.receive,
    invalidate: reads.invalidate,
    observeConnection: events.observeConnection,
    connection: events.connection,
    reset: () => { reads.reset(); operations.reset(); events.reset(); },
    revoke: (scope: string) => { journal.clear(scope); reads.reset(); operations.reset(); events.reset(); },
  };
}
