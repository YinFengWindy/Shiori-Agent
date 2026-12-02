import type { ClientMediaItem } from "../api/responses.generated";
import { messageMediaItems } from "../resources/resourceDecoding";
import type { SessionPayload } from "@yinfengwindy/shiori-sdk";

/** Host gallery position. SDK plugin paths are resolved only by the native adapter. */
export type ClientChatImageEntry = {
  historyKey: string;
  resourceId: string;
  messageId: string;
  mediaIndex: number;
  timestamp: string | null;
};

export type ChatImageHistorySourceMessage = {
  id?: string;
  seq?: number;
  role?: string;
  timestamp?: string | null;
  media?: unknown;
  media_items?: ClientMediaItem[];
};

/** Builds a stable history identity for one media item inside a chat message. */
export function buildChatImageHistoryKey(messageId: string, mediaIndex: number): string {
  return `${messageId}:${mediaIndex}`;
}

/** Collects every image that appeared in the current chat session, preserving message order. */
export function collectChatImageHistory(session: SessionPayload | null): ClientChatImageEntry[] {
  return collectChatImageHistoryFromMessages(session?.messages ?? []);
}

/** Builds chat-image entries from either the loaded chat window or a media-only bridge projection. */
export function collectChatImageHistoryFromMessages(
  messages: ReadonlyArray<ChatImageHistorySourceMessage>,
): ClientChatImageEntry[] {

  const history: ClientChatImageEntry[] = [];
  for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
    const message = messages[messageIndex];
    for (const item of messageMediaItems(message)) {
      if (item.kind !== "image") continue;
      const resourceId = item.id, mediaIndex = item.index;
      const messageId = String(message.id ?? `${message.role}-${messageIndex}`);
      history.push({
        historyKey: buildChatImageHistoryKey(messageId, mediaIndex),
        resourceId,
        messageId,
        mediaIndex,
        timestamp: message.timestamp ?? null,
      });
    }
  }
  return history;
}

/** Merges the persisted media index with loaded and incremental message media. */
export function mergeChatImageHistory(
  indexedMessages: ReadonlyArray<ChatImageHistorySourceMessage>,
  loadedMessages: ReadonlyArray<ChatImageHistorySourceMessage>,
): ClientChatImageEntry[] {
  const historyByKey = new Map<string, ClientChatImageEntry>();
  for (const entry of collectChatImageHistoryFromMessages(indexedMessages)) {
    historyByKey.set(entry.historyKey, entry);
  }
  // Loaded pages and bridge updates are newer than the index fetch, so they
  // replace an existing media slot and append newly generated images.
  for (const entry of collectChatImageHistoryFromMessages(loadedMessages)) {
    historyByKey.set(entry.historyKey, entry);
  }
  return [...historyByKey.values()];
}

/** Keeps the current selection when possible and otherwise falls back to the newest chat image. */
export function resolveChatImageSelectionKey(
  history: ClientChatImageEntry[],
  selectedHistoryKey: string,
): string {
  if (history.length === 0) {
    return "";
  }
  if (selectedHistoryKey && history.some((entry) => entry.historyKey === selectedHistoryKey)) {
    return selectedHistoryKey;
  }
  return history[history.length - 1]?.historyKey ?? "";
}

/** Finds the selected image index and falls back to the newest history item when the path is missing. */
export function findChatImageHistoryIndex(
  history: ClientChatImageEntry[],
  selectedHistoryKey: string,
): number {
  if (history.length === 0) {
    return -1;
  }
  if (!selectedHistoryKey) {
    return history.length - 1;
  }
  for (let index = history.length - 1; index >= 0; index -= 1) {
    if (history[index]?.historyKey === selectedHistoryKey) {
      return index;
    }
  }
  return history.length - 1;
}

/** Returns the history entry for the selected chat image path so callers can navigate back to its source message. */
export function findChatImageHistoryEntry(
  history: ClientChatImageEntry[],
  selectedHistoryKey: string,
): ClientChatImageEntry | null {
  if (!selectedHistoryKey) {
    return null;
  }
  return history.find((entry) => entry.historyKey === selectedHistoryKey) ?? null;
}
