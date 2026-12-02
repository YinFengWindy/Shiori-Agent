import { useEffect, useMemo, useRef, useState } from "react";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { useClientApplication } from "../application/ClientApplication";
import { useSettingsController } from "./SettingsContext";
import { modelConnectionKey, testModelConnection, type ModelConnectionTestOutcome, type ModelConnectionTestView } from "./modelConnectionTest";
import type { ModelRegistrationFormData } from "./settingsPageTypes";

/** Ignore a probe after edits, authorization changes, disconnects or a newer probe. */
export function useModelConnectionTest(registration: ModelRegistrationFormData, onTested?: (result: ModelConnectionTestOutcome) => void) {
  const services = useClientApplication(), settings = useSettingsController();
  const key = modelConnectionKey(registration), generation = services.resources.generation;
  const settingsEpoch = settings.snapshot?.epoch, settingsGeneration = settings.snapshot?.generation;
  const owner = useMemo(() => ({ key, generation, services, settingsEpoch, settingsGeneration }), [key, generation, services, settingsEpoch, settingsGeneration]);
  const latest = useLatestRef(owner), pending = useRef<symbol | null>(null);
  const [record, setRecord] = useState<{ owner: typeof owner; view: ModelConnectionTestView } | null>(null);
  useEffect(() => services.subscribeEvents(notification => {
    if (notification.type === "disconnected" || notification.type === "revoked") { pending.current = null; setRecord(null); }
  }), [services]);
  useEffect(() => () => { pending.current = null; }, []);
  async function run() {
    const token = Symbol();
    pending.current = token;
    setRecord({ owner, view: { status: "testing" } });
    let view: ModelConnectionTestOutcome;
    try { view = await testModelConnection(services.request, registration, Boolean(settings.snapshot?.models.some(item => item.id === registration.id))); }
    catch { view = { status: "failure", message: "连接测试失败，请检查连接配置后重试。" }; }
    if (pending.current !== token || latest.current !== owner || services.resources.generation !== generation) return;
    setRecord({ owner, view });
    onTested?.(view);
  }
  return { view: record?.owner === owner ? record.view : { status: "idle" as const }, run };
}
