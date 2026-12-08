import React from "react";
import { ArrowCounterClockwise, ArrowLeft, Plus } from "@phosphor-icons/react";
import type { RoleCreatePage } from "../roles/RoleCreatePage";
import { RoleCreateIdentity } from "../roles/RoleCreateIdentity";
import { RoleCreateFields } from "../roles/RoleCreateFields";
import { RoleImportControls } from "../roles/RoleImportControls";
import { selectRoleCreateState } from "../roles/roleCreateSelectors";
import { MobileButton } from "./MobileUI";

/** Touch layout for the existing shared role creation, prepared uploads and import preview. */
export function MobileRoleCreatePage(props: React.ComponentProps<typeof RoleCreatePage>) {
  const { formDirty, needsEmotionChoice, previewImagePath } = selectRoleCreateState(props.form, props.roleCardImport);
  const disabled = props.creating || props.roleCardImport.status === "previewing";
  const canCreate = !props.creating && props.bridgeReady && props.roleCardImport.status !== "previewing" && !needsEmotionChoice && !(props.roleCardImport.source && !props.roleCardImport.preview);
  return <section className="mobile-role-create mobile-role-scroll" data-testid="role-create-page">
    <header className="mobile-role-header"><MobileButton variant="paper" size="icon" aria-label="返回角色列表" disabled={props.creating} onClick={props.onBackToList}><ArrowLeft /></MobileButton><h1>新建角色</h1></header>
    <div className="mobile-role-content">
      <RoleCreateIdentity form={props.form} disabled={disabled} importedAvatar={previewImagePath} onUpdateForm={props.onUpdateForm} onPickAvatar={props.onPickAvatar} onClearAvatar={props.onClearAvatar} />
      <RoleImportControls imported={props.roleCardImport} form={props.form} disabled={props.creating || !props.bridgeReady} onImport={props.onPreviewRoleCard} onCancel={props.onCancelRoleCardImport} onUpdateForm={props.onUpdateForm} />
      <RoleCreateFields form={props.form} disabled={disabled} onUpdateForm={props.onUpdateForm} />
      <div className="mobile-role-save"><MobileButton variant="paper" icon={<ArrowCounterClockwise />} disabled={props.creating || !formDirty} onClick={props.onResetForm}>重置</MobileButton><MobileButton icon={<Plus />} loading={props.creating} disabled={!canCreate} onClick={props.onCreateRole}>{props.creating ? "正在创建…" : "创建角色"}</MobileButton></div>
    </div>
  </section>;
}
