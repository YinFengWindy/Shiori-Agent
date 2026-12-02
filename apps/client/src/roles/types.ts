import type { PluginRoleValues } from "@yinfengwindy/shiori-sdk";
import type { ClientRoleCharacter, ClientImportProvenance } from "../api/responses.generated";
/** Editable host profile; provenance is displayed, never replaced by an edit. */
export type RoleProfileDraft = {
    character?: Partial<ClientRoleCharacter>;
    import_provenance?: ClientImportProvenance | null;
};
/** Existing plugin drafts remain opaque to shared role features. */
export type PluginRoleDrafts = Record<string, PluginRoleValues>;
/** One host editor draft. File fields identify prepared uploads, never paths. */
export type RoleFormState = {
    name: string;
    description: string;
    systemPrompt: string;
    profile?: RoleProfileDraft;
    nsfwMemoryEnabled: boolean;
    naturalChatEnabled: boolean;
    pluginSettings: PluginRoleDrafts;
    avatarSource: string;
    illustrationSources: string[];
    removedIllustrations: string[];
    moodCatalog: string[];
    defaultMood: string;
    moodIllustrationBindings: Record<string, string>;
};
/** One creation draft; avatarSource is an upload ID, empty explicitly clears an imported avatar. */
export type NewRoleFormState = {
    name: string;
    description: string;
    systemPrompt: string;
    profile?: RoleProfileDraft;
    avatarSource?: string;
    importId?: string;
    emotionSelections?: Record<string, string>;
};
/** Busy action shown on its owning role card. */
export type PendingRoleCardAction = {
    roleId: string;
    action: "create" | "delete";
} | null;
export type { ClientRoleCardImportPreview as RoleCardImportPreview, ClientRoleCardImportAsset as RoleCardImportAsset, ClientRoleCardExportPreview as RoleCardExportPreview } from "../api/responses.generated";
/** Export formats supported by the authoritative role-card owner. */
export type RoleCardExportFormat = import("../api/responses.generated").ClientRoleCardExportPreview["format"];
