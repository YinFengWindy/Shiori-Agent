import React, { useState } from "react";
import { ChatCircle, DotsThree, DownloadSimple, Plus, Trash, UploadSimple, UserCircle } from "@phosphor-icons/react";
import type { RoleManagementPage } from "../roles/RoleManagementPage";
import { selectRoleCardView } from "../roles/roleCardState";
import { useRoleAssetUrl } from "../roles/useRoleAssetUrl";
import { useClientOverlay } from "../navigation/ClientNavigation";
import { MobileAvatar, MobileButton, MobileChibi, MobileField, MobileRow, MobileSheet } from "./MobileUI";

/** Compact mobile role navigation over the shared role records and action owners. */
export function MobileRoleList(props: React.ComponentProps<typeof RoleManagementPage>) {
  const [query, setQuery] = useState("");
  const [actionRoleId, setActionRoleId] = useState("");
  const assetUrl = useRoleAssetUrl();
  const selected = props.roles.find(role => role.id === actionRoleId);
  const closeActions = () => setActionRoleId("");
  useClientOverlay(Boolean(selected), { dismiss: closeActions });
  const queryText = query.trim().toLocaleLowerCase();
  const visible = props.roles.filter(role => `${role.name} ${role.description}`.toLocaleLowerCase().includes(queryText));
  function run(action: (id: string) => void): void {
    if (!selected) return;
    closeActions();
    action(selected.id);
  }
  return <section className="mobile-role-list mobile-role-scroll" data-testid="role-management-page">
    <header className="mobile-role-header"><h1>角色</h1><MobileButton variant="paper" size="icon" aria-label="新建角色" disabled={!props.bridgeReady} onClick={props.onCreateRole}><Plus /></MobileButton></header>
    <div className="mobile-role-content">
      <div className="mobile-role-top-actions"><MobileButton icon={<Plus />} disabled={!props.bridgeReady} onClick={props.onCreateRole}>新建角色</MobileButton><MobileButton variant="paper" icon={<UploadSimple />} disabled={!props.canImportRoleCard} onClick={props.onImportRoleCard}>导入角色卡</MobileButton></div>
      {props.roles.length ? <MobileField label="寻找角色" type="search" value={query} onChange={setQuery} placeholder="名称或简介" /> : null}
      <div className="mobile-role-people">{visible.map(role => {
        const card = selectRoleCardView(role, props.pendingCardAction);
        return <div className="mobile-role-person" key={role.id}>
          <button type="button" className="mobile-role-person-main" disabled={Boolean(card.pending)} onClick={() => props.onOpenRoleDetail(role.id)}>
            <MobileAvatar src={assetUrl(card.avatarPath)} alt={role.name} fallback={card.initial} hop={false} />
            <span><strong>{role.name}</strong>{card.description ? <small>{card.description}</small> : null}{card.pending ? <small role="status">{card.pending === "delete" ? "正在删除…" : "正在创建…"}</small> : null}</span>
          </button>
          <MobileButton variant="paper" size="icon" aria-label={`${role.name}的操作`} disabled={!props.bridgeReady || Boolean(card.pending)} onClick={() => setActionRoleId(role.id)}><DotsThree /></MobileButton>
        </div>;
      })}</div>
      {!visible.length ? <div className="mobile-role-empty"><MobileChibi name="roles" size={52} /><h2>{props.roles.length ? "没有找到这个角色" : "还没有角色"}</h2>{props.roles.length ? <MobileButton variant="paper" onClick={() => setQuery("")}>清除搜索</MobileButton> : null}</div> : null}
    </div>
    {selected ? <MobileSheet open onOpenChange={open => { if (!open) closeActions(); }} title={selected.name} side="right" className="mobile-role-sheet">
      <MobileRow icon={<ChatCircle />} label="去聊天" onClick={() => run(props.onGoToChat)} />
      <MobileRow icon={<UserCircle />} label="角色详情" onClick={() => run(props.onOpenRoleDetail)} />
      <MobileRow icon={<DownloadSimple />} label="导出角色卡" onClick={() => run(props.onExportRole)} />
      <MobileRow icon={<Trash />} label="删除角色" onClick={() => run(props.onDeleteRole)} />
    </MobileSheet> : null}
  </section>;
}
