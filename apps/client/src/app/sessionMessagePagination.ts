import type { SessionMessage, SessionMessagePage, SessionPayload, SessionSummary } from "@yinfengwindy/shiori-sdk";
import { createChatMessageMatcher } from "../chat/chatMessageMatching";
import type { ChatSession } from "../shared/types";

/** Converts the transport page into metadata held alongside renderer-loaded messages. */
export function getSessionPaginationState(page: SessionMessagePage) {
  return {
    limit: page.limit,
    has_more: page.has_more,
    oldest_seq: page.oldest_seq,
    newest_seq: page.newest_seq,
    total_count: page.total_count,
    before_seq: page.before_seq,
    next_before_seq: page.next_before_seq,
  };
}

function sortSessionMessages(messages: readonly SessionMessage[]): SessionMessage[] {
  const persisted = messages
    .filter((message) => typeof message.seq === "number")
    .sort((left, right) => left.seq! - right.seq!);
  const before = new Map<SessionMessage, SessionMessage[]>();
  const tail: SessionMessage[] = [];
  let previousSeq = -1;
  messages.forEach((message, index) => {
    if (message.seq != null) {
      previousSeq = Math.max(previousSeq, message.seq);
      return;
    }
    // Preserve a local row before the following reply, including when that
    // reply arrives before the user's acknowledgement. Older pages cannot anchor it.
    const anchor = messages.slice(index + 1).find((candidate) => (
      candidate.seq != null && candidate.seq > previousSeq
    ));
    if (!anchor) tail.push(message);
    else {
      const group = before.get(anchor) ?? [];
      group.push(message);
      before.set(anchor, group);
    }
  });
  return [...persisted.flatMap((message) => [...(before.get(message) ?? []), message]), ...tail];
}

/** Upserts a persisted bridge message while preserving the existing render identity. */
export function mergeSessionMessage(
  messages: readonly SessionMessage[],
  incoming: SessionMessage,
): SessionMessage[] {
  const matchedIndex = createChatMessageMatcher(messages)(incoming);
  if (matchedIndex >= 0) {
    const current = messages[matchedIndex]!;
    const nextMessages = [...messages];
    nextMessages[matchedIndex] = {
      ...incoming,
      ...(current.render_id ? { render_id: current.render_id } : {}),
    };
    return sortSessionMessages(nextMessages);
  }
  return sortSessionMessages([...messages, incoming]);
}

/** Merges bridge summary/message changes without replacing the loaded history page. */
export function mergeSessionSummaryAndMessage(
  current: SessionPayload | null,
  summary: SessionSummary,
  message: SessionMessage | null,
  additionalMessages: readonly SessionMessage[] = [],
): SessionPayload {
  const messages = current?.key === summary.key ? current.messages : [];
  const incomingMessages = additionalMessages.length > 0
    ? additionalMessages
    : (message ? [message] : []);
  let mergedMessages = messages;
  let appendedPersistedCount = 0;
  let newestSequence = current?.key === summary.key
    ? current.pagination?.newest_seq ?? null
    : null;
  for (const incomingMessage of incomingMessages) {
    const matchedMessageIndex = createChatMessageMatcher(mergedMessages)(incomingMessage);
    const matchedMessage = matchedMessageIndex >= 0 ? mergedMessages[matchedMessageIndex] : null;
    if (typeof incomingMessage.seq === "number"
      && (matchedMessageIndex < 0 || typeof matchedMessage?.seq !== "number")) {
      appendedPersistedCount += 1;
    }
    if (typeof incomingMessage.seq === "number") {
      newestSequence = Math.max(newestSequence ?? incomingMessage.seq, incomingMessage.seq);
    }
    mergedMessages = mergeSessionMessage(mergedMessages, incomingMessage);
  }
  const currentPagination = current?.key === summary.key ? current.pagination : undefined;
  const pagination = currentPagination
    ? {
        ...currentPagination,
        total_count: currentPagination.total_count + appendedPersistedCount,
        newest_seq: newestSequence,
      }
    : undefined;
  return {
    ...summary,
    messages: mergedMessages,
    ...(pagination ? { pagination } : {}),
  };
}

/** Prepends one older page while retaining optimistic and streaming messages already in memory. */
export function mergeSessionMessagePage<S extends ChatSession>(
  current: S,
  page: SessionMessagePage,
): S {
  const messages = page.messages.reduce(
    (accumulator, message) => mergeSessionMessage(accumulator, message),
    current.messages,
  );
  return {
    ...current,
    messages,
    pagination: getSessionPaginationState(page),
  };
}
