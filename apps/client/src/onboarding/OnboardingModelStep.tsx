import React, { useEffect, useRef, useState } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { useClientApplication } from "../application/ClientApplication";
import { ArrowRight } from "@phosphor-icons/react";
import { useSettingsController } from "../settings/SettingsContext";
import { ModelRegistrationFields } from "../settings/ModelRegistrationFields";
import { isModelRegistrationComplete } from "../settings/modelRegistration";
import { OnboardingCard } from "./OnboardingCard";
import { onboardingActionClass } from "./onboardingStyles";

/** Explicit first-model save uses the root's catalog draft and exact pending transaction. */
export function OnboardingModelStep({ onSaved, onBusyChange, onReact }: {
  onSaved(): Promise<unknown>;
  onBusyChange(busy: boolean): void;
  onReact?(reaction: "connectionOk" | "connectionFailed" | "modelSaveFailed"): void;
}) {
  const controller = useSettingsController();
  const services = useClientApplication(), latest = useLatestRef(controller), pending = useRef<symbol | null>(null);
  const { newModel, selectedModelId, startModel } = controller;
  useEffect(() => { if (!newModel && !selectedModelId) startModel(true); }, [newModel, selectedModelId, startModel]);
  const model = newModel ?? controller.draft?.models.find(item => item.id === selectedModelId);
  const [continuingId, setContinuingId] = useState("");
  const [failure, setFailure] = useState({ id: "", message: "" });
  const saving = controller.savePhase === "saving" || continuingId === model?.id;
  const confirmed = Boolean(model && controller.snapshot?.models.some(item => item.id === model.id));
  async function save() {
    if (!model || saving) return;
    const id = model.id, generation = services.resources.generation, token = Symbol();
    const current = () => services.resources.generation === generation && latest.current.owner === controller.owner
      && (latest.current.newModel?.id === id || latest.current.selectedModelId === id);
    pending.current = token;
    setContinuingId(id); onBusyChange(true); setFailure({ id, message: "" });
    try {
      const saved = await controller.submitModel();
      if (!current()) return;
      if (!saved) { onReact?.("modelSaveFailed"); return; }
      const data = await onSaved();
      if (!current()) return;
      if (data === null || data === false) throw new Error("模型已保存，后续读取未完成，请重新加载后继续。");
    } catch (error) {
      if (current()) {
        setFailure({ id, message: error instanceof Error ? error.message : "模型后续步骤未完成。" });
        onReact?.("modelSaveFailed");
      }
    } finally { if (pending.current === token) { pending.current = null; setContinuingId(""); onBusyChange(false); } }
  }
  if (!model) return null;
  return <OnboardingCard title="注册模型" error={controller.statusMessage || (failure.id === model.id ? failure.message : "")} onSubmit={() => void save()}
    footer={<button type="submit" className={onboardingActionClass} disabled={saving || (!confirmed && !isModelRegistrationComplete(model))}>
      {saving ? "正在保存" : controller.savePhase === "unknown" ? "确认保存结果" : confirmed || controller.savePhase === "refresh-error" ? "重新加载并继续" : "保存并继续"}
      <ArrowRight className="h-4 w-4" weight="bold" aria-hidden="true" />
    </button>}>
    <fieldset disabled={saving || confirmed} className="m-0 min-w-0 border-0 p-0">
      <ModelRegistrationFields compact registration={model} onChange={mutate => controller.updateModel(model.id, mutate)}
        onConnectionTested={result => onReact?.(result.status === "success" ? "connectionOk" : "connectionFailed")} />
    </fieldset>
  </OnboardingCard>;
}
