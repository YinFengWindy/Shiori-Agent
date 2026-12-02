import { errorMessage } from "@yinfengwindy/shiori-sdk";
import { useState } from "react";
import { ArrowRight } from "@phosphor-icons/react";
import type { RoleCreationController } from "../../../../client/src/roles/useRoleCreation";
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
  onSaved: () => Promise<unknown>;
  onBusyChange: (busy: boolean) => void;
  onReact: (reaction: OnboardingReaction) => void;
}) {
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const { previewImagePath, needsEmotionChoice } = selectRoleCreateState(creation.form, creation.imported);
  const busy = refreshing || creation.creating || creation.preparing || creation.imported.status === "previewing";
  const locked = busy || creation.status !== "editing";
  async function create() {
    if (busy || needsEmotionChoice) return;
    onBusyChange(true); setError("");
    let created = false;
    try {
      const role = await (creation.status === "unknown" ? creation.reconcile() : creation.submit());
      if (!role) { onReact("roleCreateFailed"); return; }
      created = true;
      window.localStorage.setItem("miraDesktop.activeRoleId", role.id);
      setRefreshing(true);
      await onSaved();
    } catch (failure) {
      setError(`${created ? "角色已创建，刷新失败：" : ""}${errorMessage(failure, { includeDetail: true })}`);
      if (!created) onReact("roleCreateFailed");
    }
    finally { setRefreshing(false); onBusyChange(false); }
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
