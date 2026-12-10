import React, { useEffect, useRef, useState } from "react";
import { CredentialInput, useLatestRef } from "@yinfengwindy/shiori-sdk";
import { ClientNotice } from "../feedback/ClientNotice";
import { useClientHost } from "../platform/ClientHost";
import { useSettingsController } from "./SettingsContext";
import type { ModelCredentialEdit, ModelRegistrationFormData } from "./settingsPageTypes";

/** Keep a desktop read private to the selected field. Only user edits enter the save queue. */
export function ModelCredentialField({ registration, onboarding, onEdit }: {
  registration: ModelRegistrationFormData; onboarding: boolean; onEdit(edit: ModelCredentialEdit): void;
}) {
  const { snapshot, hasSubmittedCredential, isConnected } = useSettingsController();
  const connected = isConnected();
  const host = useClientHost();
  const persisted = snapshot?.models.find(model => model.id === registration.id);
  const configured = Boolean(persisted?.credential.configured);
  const read = configured && !onboarding ? host.readModelCredential : undefined;
  const { id, credentialEdit: edit } = registration;
  const epoch = snapshot?.epoch, generation = snapshot?.generation;
  const [result, setResult] = useState<{ generation: number; value?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A remote autosave can acknowledge a replacement while the user is still typing it.
  const [typing, setTyping] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!connected || !read || epoch === undefined || generation === undefined) return;
    let active = true;
    void read({ id, expected_epoch: epoch, expected_generation: generation }).then(value => {
      if (active) setResult({ generation, value });
    }, () => { if (active) setResult({ generation }); });
    return () => { active = false; };
  }, [read, id, epoch, generation, attempt, connected]);

  const stored = connected && read && result?.generation === generation ? result?.value : undefined;
  const hiddenRemote = !host.readModelCredential && configured && edit.action === "keep" && typing === null;
  const failed = read && result !== null && result.generation === generation && result.value === undefined;
  const waiting = Boolean(read && stored === undefined && edit.action === "keep" && typing === null);
  function change(value: string) {
    setTyping(value);
    if (persisted && !hasSubmittedCredential(id) && (value === stored || (!configured && !value))) onEdit({ action: "keep" });
    else onEdit(value ? { action: "replace", value } : { action: "clear" });
  }
  const clearHidden = useLatestRef(() => {
    if (hiddenRemote) { change(""); return true; }
    return false;
  });
  // Soft keyboards can send only beforeinput when deleting an empty placeholder.
  useEffect(() => {
    const field = input.current;
    function beforeInput(event: InputEvent) {
      if (event.inputType.startsWith("delete") && clearHidden.current()) event.preventDefault();
    }
    field?.addEventListener("beforeinput", beforeInput);
    return () => field?.removeEventListener("beforeinput", beforeInput);
  }, [clearHidden]);

  return <div onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setTyping(null);
  }}>
    <CredentialInput ref={input} aria-label="API Key" readOnly={waiting}
      placeholder={hiddenRemote ? "已配置密钥（输入替换，删除清空）" : undefined}
      value={typing ?? (edit.action === "replace" ? edit.value : edit.action === "keep" ? stored ?? "" : "")}
      onChange={event => change(event.currentTarget.value)}
      onKeyDown={event => {
        if ((event.key === "Backspace" || event.key === "Delete") && clearHidden.current()) event.preventDefault();
      }} />
    {waiting && failed && <ClientNotice tone="error" message="读取模型密钥失败"
      action={{ label: "重试", busy: false, run: () => { setResult(null); setAttempt(current => current + 1); } }} />}
  </div>;
}
