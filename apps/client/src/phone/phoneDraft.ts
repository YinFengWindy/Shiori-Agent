import type { ClientPhoneMember } from "../api/responses.generated";
import type { ClientEditorIdentity } from "../navigation/clientLeaveGuard";

/** Host-owned edits; plugin configuration and login forms keep their own owner. */
export type PhoneDraftKind = "note" | "member" | "cap" | "defaults";

/** A root-lived draft, including the exact submitted action's uncertainty. */
export type PhoneDraft = {
  identity: ClientEditorIdentity;
  kind: PhoneDraftKind;
  roleId: string;
  threadId: string;
  senderId: string;
  baseline: Record<string, string>;
  fields: Record<string, string>;
  pending: boolean;
  unknown: boolean;
  discarded: boolean;
  loading: boolean;
  error: string;
  notice: string;
  member: ClientPhoneMember | null;
  deleted: boolean;
};

/** Presentation destinations contain no editor references or business snapshots. */
export type PhoneView =
  | { kind: "home" }
  | { kind: "settings" }
  | { kind: "account"; accountId: string }
  | { kind: "chat" | "info"; accountId: string; threadId: string }
  | { kind: "member"; accountId: string; threadId: string; senderId: string; from: "chat" | "info" };

/** The backend trims text; whitespace-only edits do not require leave confirmation. */
export function phoneDraftDirty(draft: PhoneDraft) {
  if (draft.kind === "cap" || draft.kind === "defaults") {
    const parse = (value: string | undefined) => !value?.trim() ? null : /^\d+$/.test(value.trim()) ? Number(value) : undefined;
    return parse(draft.fields.cap) !== parse(draft.baseline.cap);
  }
  return Object.keys(draft.fields).some(key => draft.fields[key].trim() !== (draft.baseline[key] ?? "").trim());
}

/** Exact business identity stays separate from the lifetime of an open editor. */
export function phoneDraftKey(kind: PhoneDraftKind, roleId: string, threadId = "", senderId = "") {
  return JSON.stringify([kind, kind === "defaults" ? "" : roleId, threadId, senderId]);
}

/** Validate before accepting a write, so local input errors are never unknown outcomes. */
export function phoneDraftValidation(draft: PhoneDraft) {
  if (draft.kind !== "cap" && draft.kind !== "defaults") return "";
  const value = draft.fields.cap?.trim();
  if (!value) return draft.kind === "defaults" ? "默认上限不能为空" : "";
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? "" : "每日上限须为正整数";
}
