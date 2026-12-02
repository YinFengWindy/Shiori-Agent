import { errorMessage, useLatestRef } from "@yinfengwindy/shiori-sdk";
import { useRef, useState } from "react";
import { ArrowRight } from "@phosphor-icons/react";
import type { RoleCreationController } from "../../../../client/src/roles/useRoleCreation";
import { useClientApplication } from "../../../../client/src/application/ClientApplication";
import { RoleCreateFields } from "../roles/RoleCreateFields";
import { RoleCreateIdentity } from "../roles/RoleCreateIdentity";
import { RoleImportControls } from "../roles/RoleImportControls";
import { selectRoleCreateState } from "../roles/roleCreateSelectors";
import { OnboardingCard } from "./OnboardingCard";
import type { OnboardingReaction } from "./onboardingScript";
import { onboardingActionClass } from "./onboardingStyles";

/** First-run and normal creation share the same stable target, prepared files, and reconciliation. */
export function OnboardingRoleStep({ creation, onSaved, onBusyChange, onReact }: {
  creation: RoleCreationController;
  onSaved: (roleId: string) => Promise<boolean>;
  onBusyChange: (busy: boolean) => void;
  onReact: (reaction: OnboardingReaction) => void;
}) {
  const { resources } = useClientApplication();
  const latestCreation = useLatestRef(creation);
  const pending = useRef<symbol | null>(null);
  const [failure, setFailure] = useState({ targetId: "", message: "" });
  const error = failure.targetId === creation.targetId ? failure.message : "";
  const setError = (message: string) => setFailure({ targetId: creation.targetId, message });
  const [refreshingTarget, setRefreshingTarget] = useState("");
  const refreshing = refreshingTarget === creation.targetId;
  const { previewImagePath, needsEmotionChoice } = selectRoleCreateState(creation.form, creation.imported);
  const busy = refreshing || creation.creating || creation.preparing || creation.imported.status === "previewing";
  const locked = busy || creation.status !== "editing";
  async function create() {
    if (busy || needsEmotionChoice) return;
    const targetId = creation.targetId, generation = resources.generation, token = Symbol();
    const ownsResult = () => latestCreation.current.targetId === targetId && resources.generation === generation;
    pending.current = token;
    setRefreshingTarget(targetId);
    onBusyChange(true); setError("");
    let created = false;
    try {
      const role = await (creation.status === "unknown" ? creation.reconcile() : creation.submit());
      if (!ownsResult()) return;
      if (!role) { onReact("roleCreateFailed"); return; }
      created = true;
      window.localStorage.setItem("miraDesktop.activeRoleId", role.id);
      if (!await onSaved(role.id)) throw new Error("未能确认角色列表，请重试。");
      if (!ownsResult()) return;
      // The shared owner retires only this confirmed target and guards cleanup
      // against authorization changes while resources are being released.
      await creation.completeHandoff(role.id);
    } catch (failure) {
      if (!ownsResult()) return;
      setError(`${created ? "角色已创建，刷新失败：" : ""}${errorMessage(failure, { includeDetail: true })}`);
      if (!created) onReact("roleCreateFailed");
    }
    finally {
      if (pending.current === token) {
        pending.current = null;
        setRefreshingTarget("");
        onBusyChange(false);
      }
    }
  }
  return <OnboardingCard title="创建角色" error={error || creation.error}
    headerAction={<RoleImportControls imported={creation.imported} form={creation.form} disabled={locked}
      onImport={() => void creation.previewRoleCard()} onCancel={() => void creation.cancelRoleCardImport().catch(failure => setError(errorMessage(failure)))} onUpdateForm={creation.updateForm} />}
    footer={<button type="button" className={onboardingActionClass}
      disabled={busy || needsEmotionChoice || !creation.form.name.trim()} onClick={() => void create()}>
      {busy ? "正在创建" : creation.status === "unknown" ? "确认创建结果" : creation.status === "created" ? "继续" : "创建角色"}
      <ArrowRight className="h-4 w-4" weight="bold" aria-hidden="true" />
    </button>}>
    <div className="grid gap-7 pb-4 pt-2">
      <RoleCreateIdentity form={creation.form} disabled={locked} importedAvatar={previewImagePath} onUpdateForm={creation.updateForm}
        onPickAvatar={() => void creation.pickAvatar().then(adopted => { if (adopted) onReact("avatarPicked"); })}
        onClearAvatar={() => void creation.clearAvatar().catch(failure => setError(errorMessage(failure)))} />
      <RoleCreateFields form={creation.form} disabled={locked} onUpdateForm={creation.updateForm} />
    </div>
  </OnboardingCard>;
}
