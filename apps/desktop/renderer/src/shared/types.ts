import type { SessionMessagePage, SessionSummary } from "@yinfengwindy/shiori-sdk";
import type {
  SettingsFormData,
  SettingsSnapshot,
} from "../../../../client/src/settings/settingsPageTypes";

/** Session type a channel declares; the desktop session is private. */
export type RoleChatType = "private" | "group";

/** Host-owned role work; scheduled jobs are the schedule plugin's own block. */
export type RoleTaskKind = "subagent" | "memory_maintenance";

/** Role-owned background work returned by the desktop bridge. */
export type RoleTask = {
  id: string;
  role_id: string;
  kind: RoleTaskKind;
  status: string;
  label: string;
  detail: string;
  created_at: string;
  cancellable: boolean;
};

export type ChatTurnMetrics = {
  total_tokens?: number;
  thinking_duration_ms?: number;
};

/** Referenced chat message shown above the composer before sending. */
export type ChatReplyTarget = {
  messageId: string;
  content: string;
  sender: string;
  preview: string;
};

/** Chat composer payload submitted from the desktop chat surface. */
export type ChatSendRequest = {
  content: string;
  attachments: string[];
  replyTarget: ChatReplyTarget | null;
};

/** Paginated session payload returned when a role session is opened. */
export type SessionOpenPayload = {
  session: SessionSummary;
  page: SessionMessagePage;
};

/** Lightweight persisted-message hit returned by the desktop search API. */
export type SessionSearchResult = {
  id: string;
  session_key: string;
  seq: number;
  role: string;
  preview: string;
  timestamp: string | null;
};

/** Lightweight persisted media projection used outside the paginated chat window. */
export type SessionImageHistoryMessage = {
  id: string;
  seq: number;
  timestamp: string | null;
  media: unknown[];
};

export type { RoleFormState, NewRoleFormState, RoleProfileDraft, RoleCardImportAsset, RoleCardImportPreview, PendingRoleCardAction } from "../../../../client/src/roles/types";
export type { ClientImportProvenance as RoleImportProvenance } from "../../../../client/src/api/responses.generated";

/** Search result row shown in the desktop sidebar search dialog. */
export type RoleSearchResult = {
  roleId: string;
  roleName: string;
  roleAvatarAbs: string | null;
  sessionKey: string;
  matchedMessageTimestamp: string | null;
  matchedMessageId: string | null;
  matchedMessageIndex: number | null;
  matchedMessagePreview: string;
  matchedField: "role" | "message";
};

/** Main content mode for the desktop shell. */
export type AppMainView =
  | { kind: "chat" }
  | { kind: "roles-list" }
  | { kind: "role-create" }
  | { kind: "role-detail"; roleId: string }
  | { kind: "role-assets"; roleId: string }
  | { kind: "settings" }
  | { kind: "plugin-page"; pageId: string };

export type {
  SettingsFormData,
  SettingsSnapshot,
};
