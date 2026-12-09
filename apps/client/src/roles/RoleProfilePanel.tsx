import React from "react";
import type { RoleFormState, RoleProfileDraft } from "./types";
import { RoleCardProfileForm } from "./RoleCardProfileForm";
import { RoleModelSection } from "./RoleModelSection";

type RoleProfilePanelProps = {
  roleId: string;
  roleRevision: string;
  bridgeReady: boolean;
  roleForm: RoleFormState;
  onUpdate: (next: React.SetStateAction<RoleFormState>) => void;
  onModelChanged: () => void;
  /** A mobile shell may put the same model owner on a separate destination. */
  showModels?: boolean;
};

/** The 资料 tab: the character's setting, personality and rules, then its models. */
export function RoleProfilePanel({ roleId, roleRevision, bridgeReady, roleForm, onUpdate, onModelChanged, showModels = true }: RoleProfilePanelProps) {
  const profile: RoleProfileDraft = roleForm.profile ?? {
    character: { behavior_rules: roleForm.systemPrompt },
  };

  function updateProfile(nextProfile: RoleProfileDraft): void {
    onUpdate((current) => ({
      ...current,
      profile: nextProfile,
      systemPrompt: nextProfile.character?.behavior_rules ?? current.systemPrompt,
    }));
  }

  return (
    <div className="grid gap-7" data-testid="role-detail-form-panel">
      <RoleCardProfileForm profile={profile} onUpdate={updateProfile} />
      {roleId && showModels ? <RoleModelSection roleId={roleId} roleRevision={roleRevision} bridgeReady={bridgeReady} onChanged={onModelChanged} /> : null}
    </div>
  );
}
