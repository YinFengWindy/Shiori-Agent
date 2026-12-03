import type { RoleCreationController } from "../../../../client/src/roles/useRoleCreation";
import { useClientApplication } from "../../../../client/src/application/ClientApplication";
import type { ClientRole as RoleRecord } from "../../../../client/src/api/responses.generated";
import { OnboardingErrorCard } from "../../../../client/src/onboarding/OnboardingErrorCard";
import { OnboardingModelStep } from "../../../../client/src/onboarding/OnboardingModelStep";
import { OnboardingRoleStep } from "../../../../client/src/onboarding/OnboardingRoleStep";
import { OnboardingWorkspaceStep } from "../../../../client/src/onboarding/OnboardingWorkspaceStep";
import type { OnboardingReaction, OnboardingScene } from "./onboardingScript";
import type { useOnboardingController } from "../../../../client/src/onboarding/useOnboardingController";

/** Picks the floating card for the current scene: a step's form, or the error area. */
export function OnboardingStepCard({ roleCreation, scene, controller, role, roles, locked, onSelectRole, onBusyChange, onReact }: {
  roleCreation: RoleCreationController;
  scene: OnboardingScene;
  controller: ReturnType<typeof useOnboardingController>;
  role: RoleRecord | undefined;
  roles: RoleRecord[];
  locked: boolean;
  onSelectRole: (roleId: string) => void;
  onBusyChange: (busy: boolean) => void;
  onReact: (reaction: OnboardingReaction) => void;
}) {
  const { resources } = useClientApplication();
  if (scene === "offline" || scene === "failed") {
    return (
      <OnboardingErrorCard title={scene === "offline" ? "连接桥" : "进入 Shiori"} error={controller.error}
        retrying={controller.loading} disabled={locked}
        onRetry={() => void controller.retry()} onOpenSettings={() => controller.setSettingsOpen(true)} />
    );
  }
  // Reads in flight or a workspace entry freeze the form without hiding it.
  const frozen = !controller.data || controller.loading || controller.entering;
  return (
    <fieldset disabled={frozen} className="contents">
      {scene === "model" ? <OnboardingModelStep onSaved={controller.refresh} onBusyChange={onBusyChange} onReact={onReact} /> : null}
      {scene === "role" ? <OnboardingRoleStep creation={roleCreation} onSaved={async roleId => {
        const generation = resources.generation;
        const refreshed = await controller.refresh();
        if (generation !== resources.generation || !refreshed?.roles.some(item => item.id === roleId)) return false;
        window.localStorage.setItem("miraDesktop.activeRoleId", roleId);
        return true;
      }} onBusyChange={onBusyChange} onReact={onReact} /> : null}
      {scene === "workspace" && role ? (
        <OnboardingWorkspaceStep roles={roles} role={role} entering={controller.entering} onSelect={onSelectRole} onEnter={controller.enterWorkspace} />
      ) : null}
    </fieldset>
  );
}
