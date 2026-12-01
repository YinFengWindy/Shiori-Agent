import type { ChatSendRequest } from "../shared/types";
import { canSubmitChatMessage, normalizeChatAttachmentPaths } from "./chatComposerState";

const emptyDraft: ChatSendRequest = { content: "", attachments: [], replyTarget: null };
type Submission = { id: string; request: ChatSendRequest; restored: boolean; accepted: boolean };
const drafts = new Map<string, { snapshot: ChatSendRequest; editRevision: number; submission?: Submission }>();
const submissionIds = new WeakMap<ChatSendRequest, string>();
const listeners = new Set<() => void>();

/** Desktop chats have one authoritative session per role, including while that session is loading. */
export function getChatDraftKey(activeRoleId: string, scope?: string): string | null {
  return activeRoleId ? `${scope ? JSON.stringify(scope) + ":" : ""}role:${activeRoleId}` : null;
}

/** Reads an in-memory draft; unchanged and absent drafts have stable snapshot identities. */
export function getChatDraft(key: string | null): ChatSendRequest {
  return key ? drafts.get(key)?.snapshot ?? emptyDraft : emptyDraft;
}

/** Subscribes across composer mounts; useSyncExternalStore skips unchanged session snapshots. */
export function subscribeChatDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publishChatDraft(key: string, snapshot: ChatSendRequest, editRevision: number, submission?: Submission): void {
  drafts.set(key, { snapshot, editRevision, submission });
  for (const listener of listeners) listener();
}

/** Records an explicit edit to the source session, preventing older sends from overwriting it. */
export function updateChatDraft(key: string | null, update: (draft: ChatSendRequest) => ChatSendRequest): void {
  if (!key) return;
  const current = getChatDraft(key);
  const next = update(current);
  if (next === current) return;
  publishChatDraft(key, next, (drafts.get(key)?.editRevision ?? 0) + 1);
}

/** Appends an async import result without treating its completion as a new user edit. */
export function appendImportedChatAttachments(key: string | null, paths: string[]): void {
  if (!key || !paths.length) return;
  const current = getChatDraft(key);
  const attachments = normalizeChatAttachmentPaths([...current.attachments, ...paths]);
  if (attachments.length === current.attachments.length) return;
  const entry = drafts.get(key);
  publishChatDraft(key, { ...current, attachments }, entry?.editRevision ?? 0, entry?.submission);
}

/** Capture a submission's ownership before its request is serialized or awaited. */
export function getChatDraftSubmissionId(request: ChatSendRequest): string | undefined {
  return submissionIds.get(request);
}

/** Acknowledge only the submitted/restored draft still owned by this exact send. */
export function settleChatDraftSubmission(key: string | null, submissionId: string | undefined): void {
  const entry = key ? drafts.get(key) : undefined;
  const submission = entry?.submission;
  if (!key || !entry || !submission || submission.id !== submissionId) return;
  submission.accepted = true;
  // Before submit's finally runs, the draft is already cleared. Mark acceptance
  // so a concurrent unknown-result return cannot restore it afterwards.
  if (!submission.restored) return;
  publishChatDraft(key, { content: "", replyTarget: null,
    attachments: entry.snapshot.attachments.filter(reference => !submission.request.attachments.includes(reference)),
  }, entry.editRevision + 1);
}

/** Restores failed submissions unless explicitly edited, retaining any imports completed meanwhile. */
export async function submitChatDraft(
  key: string | null,
  send: (request: ChatSendRequest) => Promise<boolean>,
): Promise<boolean> {
  const request = getChatDraft(key);
  if (!key || !canSubmitChatMessage(request.content, request.attachments)) return false;
  // Submission advances ownership too, so an older send cannot restore over a newer one.
  const editRevision = (drafts.get(key)?.editRevision ?? 0) + 1;
  const submission: Submission = { id: crypto.randomUUID(), request, restored: false, accepted: false };
  submissionIds.set(request, submission.id);
  publishChatDraft(key, { content: "", attachments: [], replyTarget: null }, editRevision, submission);
  let sent = false;
  try {
    sent = await send(request);
    return sent;
  } finally {
    const entry = drafts.get(key);
    if (!sent && !submission.accepted && entry?.submission === submission && entry.editRevision === editRevision) {
      const imported = getChatDraft(key).attachments;
      submission.restored = true;
      publishChatDraft(key, imported.length ? {
        ...request,
        attachments: normalizeChatAttachmentPaths([...request.attachments, ...imported]),
      } : request, editRevision, submission);
    } else if (entry?.submission === submission) {
      // Metadata only: keep the stable visible snapshot and its subscribers.
      drafts.set(key, { snapshot: entry.snapshot, editRevision: entry.editRevision });
    }
  }
}

/** Drop private drafts when their authentication scope is no longer authorized. */
export function clearChatDraftScope(scope: string): void {
  const prefix = JSON.stringify(scope) + ":";
  for (const key of drafts.keys()) if (key.startsWith(prefix)) drafts.delete(key);
  for (const listener of listeners) listener();
}
