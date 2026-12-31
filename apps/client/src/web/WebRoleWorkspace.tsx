import React, { useState } from "react";
import { errorMessage, useLatestRef } from "@yinfengwindy/shiori-sdk";
import { useClientApplication } from "../application/ClientApplication";
import { useClientHost } from "../platform/ClientHost";
import { useClientSessionSnapshot } from "../session/useClientSessionSnapshot";
import { ClientNotice } from "../feedback/ClientNotice";
import { RoleManagementPage } from "../roles/RoleManagementPage";
import { RoleCreatePage } from "../roles/RoleCreatePage";
import { RoleDetailPage, type RoleDetailContentProps } from "../roles/RoleDetailPage";
import { RoleAssetsPage } from "../roles/RoleAssetsPage";
import { RoleConfirmDialog } from "../roles/RoleConfirmDialog";
import { RoleCardExportDialog } from "../roles/RoleCardExportDialog";
import { deleteClientRole } from "../roles/deleteClientRole";
import type { RoleEditorController } from "../roles/useRoleEditor";
import type { RoleCreationController } from "../roles/useRoleCreation";
import type { useRoleAssets } from "../roles/useRoleAssets";
import type { useRoleCardExport } from "../roles/useRoleCardExport";
import { resolveCurrentMood, resolveMoodIllustration } from "../roles/roleMoodSelectors";
import type { useWebNavigation } from "./useWebNavigation";
import { webRoleListView, type WebViewState } from "./webHistory";
import type { AccountsController } from "../accounts/accountsController";
import type { ClientEditorIdentity } from "../navigation/ClientNavigation";
import { WebAccountsPanel } from "./WebAccountsPanel";
import { RoleMemoryPage } from "../memory/RoleMemoryPage";
import { isMobileClient } from "../mobile/MobileUI";
import { MobileRoleList } from "../mobile/MobileRoleList";
import { MobileRoleWorkspace } from "../mobile/MobileRoleWorkspace";
import { MobileRoleCreatePage } from "../mobile/MobileRoleCreatePage";
import { MobileRoleAssetsPage } from "../mobile/MobileRoleAssetsPage";

/** Browser routes compose the same role features without Windows extension slots. */
export function WebRoleWorkspace({ view, routes, ready, editor, creation, assets, exporting, accounts, retainedEditors }: {
  view: WebViewState; routes: ReturnType<typeof useWebNavigation>; ready: boolean;
  editor: RoleEditorController; creation: RoleCreationController;
  assets: ReturnType<typeof useRoleAssets>; exporting: ReturnType<typeof useRoleCardExport>;
  accounts: AccountsController; retainedEditors(): readonly ClientEditorIdentity[];
}) {
  const services = useClientApplication(), host = useClientHost();
  const currentView = useLatestRef(view);
  const snapshot = useClientSessionSnapshot(services.sessions);
  const [pendingDelete, setPendingDelete] = useState("");
  const [deleting, setDeleting] = useState(false), [error, setError] = useState("");
  const role = editor.role, form = editor.draft;
  const mobile = isMobileClient();
  const ManagementPage = mobile ? MobileRoleList : RoleManagementPage;
  const CreatePage = mobile ? MobileRoleCreatePage : RoleCreatePage;
  const AssetsPage = mobile ? MobileRoleAssetsPage : RoleAssetsPage;
  const session = snapshot.sessions[view.roleId] ?? null;
  const open = (kind: "chat" | "role-detail" | "role-assets", roleId: string) => routes.openView({ kind, roleId, imageKey: "", draftId: "", ...(mobile && kind === "role-detail" ? { mobilePage: "role-overview" as const } : {}) });
  const create = async (importCard = false) => {
    if (await routes.openView({ kind: "role-create", roleId: "", imageKey: "", draftId: creation.targetId }) && importCard) await creation.previewRoleCard();
  };
  const submit = async (reconcile = false) => {
    const generation = services.resources.generation;
    try {
      const created = await (reconcile ? creation.reconcile() : creation.submit());
      if (!created || generation !== services.resources.generation) return;
      if (await open("role-detail", created.id) && generation === services.resources.generation) {
        await creation.completeHandoff(created.id);
      }
    } catch (failure) { if (generation === services.resources.generation) setError(errorMessage(failure)); }
  };
  async function confirmDelete() {
    if (!pendingDelete || deleting) return;
    const roleId = pendingDelete;
    const generation = services.resources.generation;
    setDeleting(true); setError("");
    try {
      await deleteClientRole(services, roleId);
      if (generation !== services.resources.generation) return;
      setPendingDelete("");
      if (currentView.current.roleId === roleId) await routes.openView(webRoleListView());
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setDeleting(false); }
  }
  const detail: RoleDetailContentProps | null = view.kind === "role-detail" ? {
    activeRole: role,
    activeTab: view.account ? "accounts" : view.roleTab ?? "profile",
    bridgeReady: ready,
    slots: {
      accounts: <WebAccountsPanel owner={accounts} target={view.account} retainedEditors={retainedEditors} onOpen={routes.openAccount} onClosed={routes.closeAccount} />,
      memory: <RoleMemoryPage roleId={view.roleId} />,
    },
    previewAvatar: form.avatarSource || role?.avatar_resource?.id || null,
    currentMood: resolveCurrentMood({ activeSession: session, detailRole: role, roleForm: form }),
    roleForm: form,
    roleFormDirty: editor.dirty,
    savingRole: editor.saving,
    onGoToChat: () => void open("chat", view.roleId),
    onOpenAssetsPage: () => void open("role-assets", view.roleId),
    onRoleModelChanged: () => void services.sessions.refreshRoles(),
    onUpdateRoleForm: editor.updateForm,
    onResetRoleForm: editor.reset,
    onSaveRole: () => void editor.save(),
  } : null;
  const creating = creation.creating || creation.preparing || creation.status !== "editing";
  return <>
    {view.kind !== "chat" ? <>
      <ClientNotice tone={error || editor.error || assets.error || creation.error ? "error" : "info"} message={error || editor.error || assets.error || creation.error || (view.kind === "role-create" && creation.status === "created" ? "角色已创建" : "")}
        action={view.kind === "role-create" && creation.status !== "editing" ? { label: creation.status === "unknown" ? "确认创建结果" : "打开角色", busy: creation.creating, run: () => submit(true) } : undefined} />
      {view.kind === "roles-list" ? <ManagementPage activeRoleId={view.roleId} bridgeReady={ready}
        canImportRoleCard={ready && !creating && creation.imported.status === "idle"}
        pendingCardAction={deleting ? { roleId: pendingDelete, action: "delete" } : null} roles={snapshot.roles}
        onOpenRoleDetail={id => void open("role-detail", id)} onGoToChat={id => void open("chat", id)}
        onDeleteRole={setPendingDelete} onCreateRole={() => void create()} onImportRoleCard={() => void create(true)}
        onExportRole={id => void exporting.open(id)} /> : null}
      {view.kind === "role-create" ? <CreatePage bridgeReady={ready} creating={creating} form={creation.form}
        onBackToList={routes.backToRoles} onCreateRole={() => void submit()} onResetForm={() => void creation.reset().catch(failure => setError(errorMessage(failure)))}
        onUpdateForm={creation.updateForm} onPickAvatar={() => void creation.pickAvatar()} onClearAvatar={() => void creation.clearAvatar().catch(failure => setError(errorMessage(failure)))}
        roleCardImport={creation.imported} onPreviewRoleCard={() => void creation.previewRoleCard()}
        onCancelRoleCardImport={() => void creation.cancelRoleCardImport().catch(failure => setError(errorMessage(failure)))} /> : null}
      {detail && (mobile ? <MobileRoleWorkspace {...detail}
        mobilePage={view.mobilePage} onBack={routes.goBack}
        onOpenTab={roleTab => void routes.openView({ ...view, mobilePage: undefined, roleTab })}
        onOpenModel={() => void routes.openView({ kind: "role-detail", roleId: view.roleId, imageKey: "", draftId: "", mobilePage: "role-model" })}
        onExport={() => void exporting.open(view.roleId)} onDelete={() => setPendingDelete(view.roleId)} />
        : <RoleDetailPage {...detail} onBackToList={routes.backToRoles}
          moodIllustrationUrl={host.assetUrl(resolveMoodIllustration({ activeSession: session, detailRole: role, roleForm: form }))}
          onRequestTabChange={(tab, commit) => routes.requestRetained(() => { routes.setRoleTab(tab); commit(); })} />)}
      {view.kind === "role-assets" ? <AssetsPage activeRole={role} bridgeReady={ready} savingSelection={assets.saving}
        roleForm={form} selectedAvatarAsset={role?.avatar ?? ""} selectedChatBackground={role?.chat_background ?? ""}
        onBackToDetail={mobile ? routes.goBack : () => void open("role-detail", view.roleId)} onPickAssets={category => void assets.pick(category)}
        onRemoveAsset={key => void assets.remove(key)} onUpdateAssetOrganization={assets.organize}
        onSaveSelections={selection => void assets.select(selection ?? {})} /> : null}
    </> : null}
    <RoleCardExportDialog controller={exporting} />
    <RoleConfirmDialog open={Boolean(pendingDelete)} title="删除角色" description="删除角色及其会话，无法恢复。"
      busy={deleting} onClose={() => { if (!deleting) setPendingDelete(""); }} onConfirm={() => void confirmDelete()} confirmLabel="删除" />
  </>;
}
