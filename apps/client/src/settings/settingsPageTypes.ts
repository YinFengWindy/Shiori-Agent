import type { DraftSavePhase } from "@yinfengwindy/shiori-sdk";
import type { ClientModelRegistration, ClientSettingsSnapshot } from "../api/responses.generated";
import type { ModelFieldsPatch, ModelRemoval } from "../api/requests.generated";

/** Save feedback shared by the settings controller and existing status components. */
export type SettingsSavePhase = DraftSavePhase;

/** One tab within a settings section. */
export type SettingsSubsection = { id: string; label: string };

/** Safe persisted settings returned by the common backend owner. */
export type SettingsSnapshot = ClientSettingsSnapshot;
/** Credential intent remains only in the current editor and pending attempt. */
export type ModelCredentialEdit = NonNullable<ModelFieldsPatch["credential"]>;
/** Editable model fields plus a separate intent; existing secrets are never hydrated. */
export type ModelRegistrationFormData = ClientModelRegistration & { credentialEdit: ModelCredentialEdit };
/** Current editable host fields and explicitly confirmed model removals. */
export type SettingsFormData = Pick<SettingsSnapshot, "advanced" | "streaming_enabled"> & {
  models: ModelRegistrationFormData[];
  removals: ModelRemoval[];
};
/** Apply one immutable edit to the sole settings draft. */
export type SettingsDraftUpdater = (mutator: (current: SettingsFormData) => SettingsFormData) => void;
/** Portable sections all edit the same host settings draft. */
export type SettingsSectionEditorProps = {
  draft: SettingsFormData;
  subsectionId: string;
  updateDraft: SettingsDraftUpdater;
};
