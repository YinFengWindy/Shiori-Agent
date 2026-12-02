import React from "react";
import { ClientNotice } from "../feedback/ClientNotice";
import { RoleConfirmDialog } from "../roles/RoleConfirmDialog";
import { ModelRegistrationDetails } from "./ModelRegistrationDetails";
import { ModelRegistrationList } from "./ModelRegistrationList";
import { useSettingsController } from "./SettingsContext";

/** Model pages project the root's selected detail, unfinished draft and removal decision. */
export function ModelsSettingsSection() {
  const controller = useSettingsController();
  const { draft, newModel, selectedModelId, pendingRemoval } = controller;
  if (!draft) return null;
  const active = newModel?.id === selectedModelId ? newModel : draft.models.find(model => model.id === selectedModelId);
  const names = [...new Set(pendingRemoval?.references.map(reference => reference.role_name) ?? [])];
  return <>
    {controller.removalError ? <ClientNotice tone="error" message={controller.removalError} /> : null}
    {active ? <ModelRegistrationDetails registration={active} isDraft={Boolean(newModel)} canDelete={!controller.removalLoading}
      onBack={() => controller.selectModel(null)} onChange={mutate => controller.updateModel(active.id, mutate)}
      onDelete={() => { if (newModel) controller.discardNewModel(); else void controller.requestRemoval(active.id); }} />
      : <ModelRegistrationList registrations={draft.models} onCreate={() => controller.startModel()} onOpen={controller.selectModel} />}
    <RoleConfirmDialog open={pendingRemoval !== null} title="删除模型" confirmLabel="删除" onClose={controller.cancelRemoval}
      description={names.length ? `删除后，${names.join("、")} 将失去所绑定的模型，需要重新选择。` : "删除后无法恢复。"}
      onConfirm={controller.confirmRemoval} />
  </>;
}
