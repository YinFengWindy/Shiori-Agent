import React, { useId, useState } from "react";
import type { RoleAssetCategory } from "@yinfengwindy/shiori-sdk";
import { SelectControl } from "@yinfengwindy/shiori-sdk/host-internal";
import { ArrowLeft, ImageSquare, UserCircle } from "@phosphor-icons/react";
import type { RoleAssetsPage } from "../roles/RoleAssetsPage";
import { RoleAssetCategoryGroups } from "../roles/RoleAssetCategoryGroups";
import { RoleAssetPreviewPane } from "../roles/RoleAssetPreviewPane";
import { RoleConfirmDialog } from "../roles/RoleConfirmDialog";
import { currentRoleAsset, resolveRoleAssetPreview, type RoleAssetMode } from "../roles/roleAssetPreview";
import { getRoleAssetCategories, moveRoleAssetToCategory } from "../roles/roleAssetCategories";
import { applyMoodToIllustration, getMoodForIllustration } from "../roles/roleMoodBindingSelection";
import { useRoleAssetUrl } from "../roles/useRoleAssetUrl";
import { useClientOverlay } from "../navigation/ClientNavigation";
import { MobileButton, MobileSheet } from "./MobileUI";

/** Mobile selection lives in a sheet; category, file and selection persistence remain shared. */
export function MobileRoleAssetsPage(props: React.ComponentProps<typeof RoleAssetsPage>) {
  const assetUrl = useRoleAssetUrl();
  const [mode, setMode] = useState<RoleAssetMode>("avatar");
  const [focusedPath, setFocusedPath] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [pendingRemove, setPendingRemove] = useState("");
  const locked = !props.bridgeReady || props.savingSelection;
  const categories = getRoleAssetCategories(props.activeRole);
  const preview = resolveRoleAssetPreview({ mode, role: props.activeRole, focusedPath, selectedAvatarAsset: props.selectedAvatarAsset, selectedChatBackground: props.selectedChatBackground });
  const current = currentRoleAsset(mode, props.activeRole, props.selectedAvatarAsset, props.selectedChatBackground);
  const removeResource = props.activeRole?.illustration_resources?.find(item => item.asset_key === pendingRemove)?.resource.id;
  useClientOverlay(previewOpen, { dismiss: () => setPreviewOpen(false) });
  const select = (path: string) => props.onSaveSelections(mode === "avatar" ? { avatarAsset: path } : { chatBackground: path });
  function bindMood(mood: string): void {
    if (!preview?.inLibrary) return;
    props.onSaveSelections({ moodIllustrationBindings: applyMoodToIllustration(props.roleForm.moodIllustrationBindings, preview.relPath, mood.trim()) });
  }
  function moveAsset(categoryId: string): void {
    if (!preview?.inLibrary || locked) return;
    const bindings = moveRoleAssetToCategory(props.activeRole?.asset_category_bindings ?? {}, preview.relPath, categoryId);
    void props.onUpdateAssetOrganization(categories, bindings);
  }
  return <section className="mobile-role-assets mobile-role-scroll" data-testid="role-assets-page">
    <header className="mobile-role-header"><MobileButton variant="paper" size="icon" aria-label="返回角色详情" onClick={props.onBackToDetail}><ArrowLeft /></MobileButton><h1>角色素材</h1></header>
    <div className="mobile-role-content">
      <div className="mobile-role-top-actions"><MobileButton variant="paper" icon={<UserCircle />} onClick={() => { setMode("avatar"); setFocusedPath(""); setPreviewOpen(true); }}>当前头像</MobileButton><MobileButton variant="paper" icon={<ImageSquare />} onClick={() => { setMode("chat-background"); setFocusedPath(""); setPreviewOpen(true); }}>聊天背景</MobileButton></div>
      <RoleAssetCategoryGroups key={props.activeRole?.id ?? ""} role={props.activeRole} bridgeReady={props.bridgeReady} saving={props.savingSelection} focusedAssetPath={focusedPath} onPickAssets={props.onPickAssets} onFocusAsset={path => { setFocusedPath(path); setPreviewOpen(true); }} onUpdateOrganization={props.onUpdateAssetOrganization} />
    </div>
    {!pendingRemove ? <MobileSheet open={previewOpen} onOpenChange={setPreviewOpen} title="素材详情" side="right" className="mobile-role-sheet mobile-role-asset-sheet">
      <RoleAssetPreviewPane mode={mode} preview={preview} current={current} previewMood={getMoodForIllustration(preview?.inLibrary ? preview.relPath : "", props.roleForm.moodIllustrationBindings)} locked={locked} onModeChange={setMode} onApply={select} onClearCurrent={() => select("")} onDelete={path => { setPreviewOpen(false); setPendingRemove(path); }} onSaveMoodBinding={bindMood} />
      {previewOpen && preview?.inLibrary ? <AssetCategoryField key={preview.relPath}
        categories={categories} value={props.activeRole?.asset_category_bindings?.[preview.relPath] ?? categories[0].id}
        disabled={locked} onValueChange={moveAsset} /> : null}
    </MobileSheet> : null}
    <RoleConfirmDialog open={Boolean(pendingRemove)} title="删除素材" description="删除后这张图片会从角色素材库中移除，无法恢复。" confirmLabel="删除" busy={props.savingSelection} onClose={() => setPendingRemove("")} onConfirm={() => { props.onRemoveAsset(pendingRemove); setPendingRemove(""); setPreviewOpen(false); setFocusedPath(""); }}>
      {removeResource ? <img className="mobile-role-delete-preview" src={assetUrl(removeResource)} alt="待删除的素材" /> : null}
    </RoleConfirmDialog>
  </section>;
}

/** Removing or replacing the previewed asset also dismisses its picker and unregisters its Back entry. */
function AssetCategoryField({ categories, value, disabled, onValueChange }: {
  categories: readonly RoleAssetCategory[];
  value: string;
  disabled: boolean;
  onValueChange(value: string): void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  useClientOverlay(open, { dismiss: () => setOpen(false) });
  return <div className="mobile-role-category-select">
    <label htmlFor={id}>所属分类</label>
    <SelectControl id={id} aria-label="所属分类" value={value} disabled={disabled}
      options={categories.map(category => ({ value: category.id, label: category.name }))}
      onValueChange={onValueChange} open={open} onOpenChange={setOpen} />
  </div>;
}
