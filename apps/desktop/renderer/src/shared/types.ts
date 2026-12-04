import type {
  SettingsFormData,
  SettingsSnapshot,
} from "../../../../client/src/settings/settingsPageTypes";

/** Session type a channel declares; the desktop session is private. */
export type RoleChatType = "private" | "group";

export type { ChatTurnMetrics, ChatReplyTarget, ChatSendRequest, ChatMessageReference } from "../../../../client/src/shared/types";

export type { RoleFormState, NewRoleFormState, RoleProfileDraft, RoleCardImportAsset, RoleCardImportPreview, PendingRoleCardAction } from "../../../../client/src/roles/types";
export type { ClientImportProvenance as RoleImportProvenance } from "../../../../client/src/api/responses.generated";

export type { RoleSearchResult } from "../../../../client/src/search/clientSearch";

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
