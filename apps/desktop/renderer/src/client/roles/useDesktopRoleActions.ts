import { useState } from "react";
import { errorMessage, useLatestRef } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../../../../../client/src/application/ClientApplication";
import type { RoleCreationController } from "../../../../../client/src/roles/useRoleCreation";
import type { RoleEditorController } from "../../../../../client/src/roles/useRoleEditor";
import type { ClientRole } from "../../../../../client/src/api/responses.generated";
import { deleteClientRole } from "../../../../../client/src/roles/deleteClientRole";
import { waitForMinimumRoleCardBusy } from "../../app/appState";
import { mascotFeedback as feedback } from "../../shared/mascot/mascotFeedback";

/** Desktop feedback and route effects surround the shared persistence commands. */
export function useDesktopRoleActions({ services, editor, creation, lifetime, openCreated, afterDelete }: {
  services: ClientApplicationServices; editor: RoleEditorController; creation: RoleCreationController;
  lifetime: string;
  openCreated(role: ClientRole): Promise<void>;
  afterDelete(roleId: string): void;
}) {
  const currentLifetime = useLatestRef(lifetime);
  const [deletion, setDeletion] = useState({ lifetime: "", roleId: "" });
  const [pendingDeletes] = useState(() => new Set<string>());
  const deletingRoleId = deletion.lifetime === lifetime ? deletion.roleId : "";
  async function createRole(reconcile = false) {
    const generation = services.resources.generation;
    const ownsResult = () => currentLifetime.current === lifetime && services.resources.generation === generation;
    const role = await (reconcile ? creation.reconcile() : creation.submit());
    if (!role || !ownsResult()) return;
    try { await openCreated(role); }
    catch (error) { if (ownsResult()) feedback.error(`角色已创建，打开失败：${errorMessage(error)}`); return; }
    if (!ownsResult()) return;
    try { await creation.reset(); }
    catch (error) { if (ownsResult()) feedback.error(`角色已创建，临时资源清理失败：${errorMessage(error)}`); }
  }
  async function deleteRole(roleId: string) {
    if (!roleId || pendingDeletes.has(lifetime)) return;
    pendingDeletes.add(lifetime);
    setDeletion({ lifetime, roleId });
    const generation = services.resources.generation;
    const started = Date.now();
    try {
      await deleteClientRole(services, roleId);
      if (currentLifetime.current !== lifetime || services.resources.generation !== generation) return;
      afterDelete(roleId);
      feedback.success("角色已删除", { persona: "roleDeleted" });
    } catch (error) { if (currentLifetime.current === lifetime && services.resources.generation === generation) feedback.error(`角色删除失败：${errorMessage(error)}`); }
    finally {
      await waitForMinimumRoleCardBusy(started); pendingDeletes.delete(lifetime);
      setDeletion(current => current.lifetime === lifetime ? { lifetime, roleId: "" } : current);
    }
  }
  return {
    createRole, deleteRole, deletingRoleId,
    saveRole: async () => { if (await editor.save()) feedback.success("角色已保存"); },
  };
}
