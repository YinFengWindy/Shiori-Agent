import { useCallback, useSyncExternalStore } from "react";
import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientHost, ClientFileSelection, ClientFileContext } from "../platform/ClientHost";
import { appendImportedChatAttachments, getChatDraft } from "./chatDraftStore";

/** A selected file remains available for retry until it is ready or removed. */
export type PreparingAttachment = {
  id: string;
  name: string;
  previewUrl: string;
  status: "uploading" | "failed";
  error: string;
};
type Work = {
  view: PreparingAttachment;
  file: ClientFileSelection;
  context: ClientFileContext;
  controller: AbortController;
  host: ClientHost;
};
const work = new Map<string, Map<string, Work>>();
const snapshots = new Map<string, readonly PreparingAttachment[]>();
const empty: readonly PreparingAttachment[] = [];
const listeners = new Set<() => void>();

function publish(key: string): void {
  snapshots.set(key, [...(work.get(key)?.values() ?? [])].map(item => item.view));
  for (const listener of listeners) listener();
}
function release(item: Work): void {
  item.controller.abort();
  item.host.releaseSelection(item.file);
}
async function run(key: string, item: Work): Promise<void> {
  try {
    const policy = await item.host.filePolicy("chat");
    if (work.get(key)?.get(item.view.id) !== item || item.host.isAuthorized?.() === false) {
      if (work.get(key)?.get(item.view.id) === item) { work.get(key)!.delete(item.view.id); release(item); publish(key); }
      return;
    }
    if ((work.get(key)?.size ?? 0) + getChatDraft(key).attachments.length > policy.max_count) throw new Error(`每个草稿最多添加 ${policy.max_count} 个附件`);
    if (item.file.size > policy.max_file_bytes) throw new Error(`附件不能超过 ${Math.floor(policy.max_file_bytes / 1024 / 1024)} MB`);
    const attachment = await item.host.prepareFile(item.file, item.context, item.controller.signal);
    if (work.get(key)?.get(item.view.id) !== item || item.host.isAuthorized?.() === false) {
      if (work.get(key)?.get(item.view.id) === item) {
        work.get(key)!.delete(item.view.id);
        release(item);
        publish(key);
      }
      await item.host.discardAttachments([attachment.attachment_id]);
      return;
    }
    work.get(key)!.delete(item.view.id);
    release(item);
    item.host.registerAttachment(attachment);
    appendImportedChatAttachments(key, [attachment.attachment_id]);
    publish(key);
  } catch (error) {
    if (work.get(key)?.get(item.view.id) !== item) return;
    item.view = { ...item.view, status: "failed", error: errorMessage(error) };
    publish(key);
  }
}

/** Prepare sequentially, retaining failures and binding each result to its original draft. */
export async function prepareChatAttachments(key: string | null, files: ClientFileSelection[], host: ClientHost, roleId: string): Promise<void> {
  if (!key || host.isAuthorized?.() === false) { files.forEach(host.releaseSelection); return; }
  const queue = work.get(key) ?? new Map<string, Work>();
  work.set(key, queue);
  const selected = files.map(file => {
    const item: Work = {
      view: { id: crypto.randomUUID(), name: file.name, previewUrl: file.previewUrl ?? "", status: "uploading", error: "" },
      file, context: { purpose: "chat", roleId }, controller: new AbortController(), host,
    };
    queue.set(item.view.id, item);
    return item;
  });
  publish(key);
  for (const item of selected) {
    if (queue.get(item.view.id) === item) await run(key, item);
  }
}

/** Removing a pending upload also prevents its late result from entering the draft. */
export function removePreparingAttachment(key: string | null, id: string): void {
  if (!key) return;
  const item = work.get(key)?.get(id);
  if (!item) return;
  work.get(key)!.delete(id);
  release(item);
  publish(key);
}

/** Retry only the selected failed file, never replay a chat send. */
export function retryPreparingAttachment(key: string | null, id: string): void {
  if (!key) return;
  const item = work.get(key)?.get(id);
  if (!item || item.view.status !== "failed") return;
  item.controller = new AbortController();
  item.view = { ...item.view, status: "uploading", error: "" };
  publish(key);
  void run(key, item);
}

/** Remove pending files and previews when the owning device authorization is lost. */
export function clearChatAttachmentScope(scope: string): void {
  const prefix = JSON.stringify(scope) + ":";
  for (const [key, queue] of work) {
    if (!key.startsWith(prefix)) continue;
    for (const item of queue.values()) release(item);
    work.delete(key);
    snapshots.delete(key);
  }
  for (const listener of listeners) listener();
}

/** Pending and failed files both block draft submission until resolved or removed. */
export function getPreparingAttachments(key: string | null): readonly PreparingAttachment[] { return key ? snapshots.get(key) ?? empty : empty; }

/** Stable snapshots keep separate composers subscribed to their own pending files. */
export function usePreparingAttachments(key: string | null) {
  const read = useCallback(() => getPreparingAttachments(key), [key]);
  const subscribe = useCallback((listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  return useSyncExternalStore(subscribe, read, read);
}
