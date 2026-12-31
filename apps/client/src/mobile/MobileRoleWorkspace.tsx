import React from "react";
import { ArrowCounterClockwise, ArrowLeft, BookOpen, Brain, ChatCircle, Check, DownloadSimple, ImageSquare, SlidersHorizontal, Trash, UserCircle } from "@phosphor-icons/react";
import type { MobilePage } from "../web/webHistory";
import type { RoleDetailContentProps } from "../roles/RoleDetailPage";
import { RoleProfilePanel } from "../roles/RoleProfilePanel";
import { RoleCapabilitiesPanel } from "../roles/RoleCapabilitiesPanel";
import { RoleModelSection } from "../roles/RoleModelSection";
import { selectRoleDetailSaveState } from "../roles/roleDetailSaveState";
import { useRoleAssetUrl } from "../roles/useRoleAssetUrl";
import type { RoleDetailTabId } from "../roles/RoleDetailTabs";
import { MobileAvatar, MobileButton, MobileField, MobileRow } from "./MobileUI";

type MobileRoleWorkspaceProps = RoleDetailContentProps & {
  mobilePage?: MobilePage;
  onBack(): void;
  onOpenModel(): void;
  onOpenTab(tab: RoleDetailTabId): void;
  onExport(): void;
  onDelete(): void;
};

/** Mobile page structure; the supplied root editor remains the sole profile and persistence owner. */
export function MobileRoleWorkspace(props: MobileRoleWorkspaceProps) {
  const assetUrl = useRoleAssetUrl();
  const role = props.activeRole;
  const tab = props.activeTab ?? "profile";
  const overview = props.mobilePage === "role-overview";
  const modelPage = props.mobilePage === "role-model";
  const editing = !overview && !modelPage && (tab === "profile" || tab === "capabilities");
  const save = selectRoleDetailSaveState({ dirty: props.roleFormDirty, saving: props.savingRole, bridgeReady: props.bridgeReady });
  const title = overview ? "角色详情" : modelPage ? "模型" : ({ profile: "角色设定", memory: "记忆", capabilities: "角色能力", accounts: "角色账号", affection: "好感度" } satisfies Record<RoleDetailTabId, string>)[tab];
  return <section className="mobile-role-detail mobile-role-scroll" data-testid="role-detail-page">
    <header className="mobile-role-header"><MobileButton variant="paper" size="icon" aria-label="返回" onClick={props.onBack}><ArrowLeft /></MobileButton><h1>{title}</h1></header>
    {!role ? <p className="mobile-role-loading" role="status">正在读取角色…</p> : <div className="mobile-role-content">
      {overview ? <>
        <div className="mobile-role-overview-identity"><button type="button" className="mobile-role-avatar-action" onClick={props.onOpenAssetsPage} aria-label="更换角色形象"><MobileAvatar size="lg" src={assetUrl(props.previewAvatar ?? "")} alt={props.roleForm.name || role.name} hop={false} /></button><div><h2>{props.roleForm.name || role.name}</h2>{props.roleForm.description ? <p>{props.roleForm.description}</p> : null}{props.currentMood ? <small>{props.currentMood}</small> : null}</div></div>
        <MobileButton className="mobile-role-chat-button" icon={<ChatCircle />} disabled={!props.bridgeReady} onClick={props.onGoToChat}>和 {role.name} 聊聊</MobileButton>
        <div className="mobile-role-section"><h2>角色</h2><MobileRow icon={<UserCircle />} label="角色设定" onClick={() => props.onOpenTab("profile")} /><MobileRow icon={<Brain />} label="模型" onClick={props.onOpenModel} /><MobileRow icon={<SlidersHorizontal />} label="角色能力" onClick={() => props.onOpenTab("capabilities")} /></div>
        <div className="mobile-role-section"><h2>一起留下的</h2><MobileRow icon={<ImageSquare />} label="素材库" value={`${role.illustrations.length} 张`} onClick={props.onOpenAssetsPage} />{props.slots?.memory ? <MobileRow icon={<BookOpen />} label="记忆" onClick={() => props.onOpenTab("memory")} /> : null}</div>
        {props.slots?.accounts ? <div className="mobile-role-section"><h2>连接</h2><MobileRow icon={<UserCircle />} label="角色账号" onClick={() => props.onOpenTab("accounts")} /></div> : null}
        <div className="mobile-role-section"><MobileRow icon={<DownloadSimple />} label="导出角色卡" disabled={!props.bridgeReady} onClick={props.onExport} /><MobileRow icon={<Trash />} label="删除角色" disabled={!props.bridgeReady || props.savingRole} onClick={props.onDelete} /></div>
      </> : modelPage ? <RoleModelSection roleId={role.id} bridgeReady={props.bridgeReady} onChanged={props.onRoleModelChanged} />
        : tab === "profile" ? <div className="mobile-role-form"><MobileField label="角色名称" value={props.roleForm.name} onChange={name => props.onUpdateRoleForm(current => ({ ...current, name }))} /><MobileField label="角色简介" value={props.roleForm.description} onChange={description => props.onUpdateRoleForm(current => ({ ...current, description }))} /><RoleProfilePanel roleId={role.id} bridgeReady={props.bridgeReady} roleForm={props.roleForm} onUpdate={props.onUpdateRoleForm} onModelChanged={props.onRoleModelChanged} showModels={false} /></div>
          : tab === "capabilities" ? <div className="mobile-role-capabilities"><RoleCapabilitiesPanel roleForm={props.roleForm} onUpdate={props.onUpdateRoleForm} /></div>
            : tab === "memory" ? props.slots?.memory : tab === "accounts" ? props.slots?.accounts : props.slots?.affection}
      {editing ? <div className="mobile-role-save"><MobileButton variant="paper" icon={<ArrowCounterClockwise />} disabled={!save.canReset} onClick={props.onResetRoleForm}>重置</MobileButton><MobileButton icon={<Check />} loading={save.saving} disabled={!save.canSave} onClick={props.onSaveRole}>{save.saveLabel}</MobileButton></div> : null}
    </div>}
  </section>;
}
