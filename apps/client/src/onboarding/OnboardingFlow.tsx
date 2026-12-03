import React, { useState } from "react";
import type { RoleCreationController } from "../roles/useRoleCreation";
import type { OnboardingController } from "./useOnboardingController";
import { OnboardingModelStep } from "./OnboardingModelStep";
import { OnboardingRoleStep } from "./OnboardingRoleStep";
import { OnboardingWorkspaceStep } from "./OnboardingWorkspaceStep";
import { OnboardingProgress } from "./OnboardingProgress";
import { OnboardingErrorCard } from "./OnboardingErrorCard";
import { onboardingSecondaryClass } from "./onboardingStyles";

/** Portable first-run view; device chrome and reconnect policy stay in the supplied controller. */
export function OnboardingFlow({ controller, creation, onOpenSettings }: {
  controller: OnboardingController; creation: RoleCreationController; onOpenSettings(): void;
}) {
  const [busy, setBusy] = useState(false), [selected, setSelected] = useState("");
  const step = creation.status === "created" ? "role" : controller.progress?.step;
  const roles = controller.data?.roles ?? [], role = roles.find(item => item.id === selected) ?? roles[0];
  return <div className="grid min-h-0 content-start gap-5 p-4">
    <div className="flex items-center justify-between gap-3"><OnboardingProgress step={step} />
      <button type="button" className={onboardingSecondaryClass} disabled={busy || !controller.canSkip} onClick={controller.skip}>跳过</button>
      <button type="button" className={onboardingSecondaryClass} onClick={onOpenSettings}>设置</button>
    </div>
    {controller.error ? <OnboardingErrorCard title="首次设置" error={controller.error} retrying={controller.loading} disabled={busy}
      onRetry={() => { void controller.retry(); }} onOpenSettings={onOpenSettings} /> : !controller.data ? <p role="status">正在加载…</p>
      : step === "model" ? <OnboardingModelStep onSaved={controller.refresh} onBusyChange={setBusy} />
      : step === "role" ? <OnboardingRoleStep creation={creation} onBusyChange={setBusy}
        onSaved={async id => { const data = await controller.refresh(); if (!data?.roles.some(item => item.id === id)) return false; setSelected(id); return true; }} />
      : role ? <OnboardingWorkspaceStep roles={roles} role={role} entering={controller.entering} onSelect={setSelected} onEnter={controller.enterWorkspace} /> : null}
  </div>;
}
