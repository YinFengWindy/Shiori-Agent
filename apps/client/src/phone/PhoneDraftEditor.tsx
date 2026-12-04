import React, { useState } from "react";
import { inputClass, textareaClass } from "@yinfengwindy/shiori-sdk";
import { ClientConfirmDialog } from "../feedback/ClientConfirmDialog";
import { useClientOverlay } from "../navigation/ClientNavigation";
import { compactPrimaryButtonClass, compactTextButtonClass, compactDangerTextButtonClass } from "../shared/styles";
import type { PhoneWorkspaceOwner, PhoneDraft } from "./phoneWorkspace";

/** Typing remains editable while the submitted snapshot is pending. */
export function PhoneDraftEditor({ owner, draft }: { owner: PhoneWorkspaceOwner; draft: PhoneDraft }) {
  const [confirming, setConfirming] = useState(false);
  useClientOverlay(confirming, { dismiss: () => setConfirming(false), canDismiss: () => !draft.pending });
  const keys = draft.kind === "member" ? ["brief", "profile"] : draft.kind === "note" ? ["note"] : ["cap"];
  const labels: Record<string, string> = {
    brief: "速记", profile: "成员档案", note: "会话备注",
    cap: draft.kind === "defaults" ? "默认每日上限" : "每日上限（空白表示继承）",
  };
  const unread = !Object.keys(draft.baseline).length;
  return <section className="grid gap-2 rounded-md bg-surface-soft p-3">
    {draft.loading ? <p role="status">正在读取…</p> : draft.deleted ? <p>暂无成员档案</p> : unread ? null : <>
      {draft.member ? <>
        <span>{draft.member.call_name} · {draft.senderId}</span>
        <span className="text-caption text-ink-muted">{draft.member.nicknames.join(" · ")}</span>
      </> : null}
      {keys.map(key => <label key={key} className="grid gap-1 text-caption text-ink-muted">
        {labels[key]}
        {key === "profile" || key === "note" ? (
          <textarea className={textareaClass} rows={6} value={draft.fields[key] ?? ""} onChange={event => owner.edit(draft.identity, key, event.target.value)} />
        ) : (
          <input className={inputClass} inputMode={key === "cap" ? "numeric" : undefined} value={draft.fields[key] ?? ""} onChange={event => owner.edit(draft.identity, key, event.target.value)} />
        )}
      </label>)}
      <div className="flex flex-wrap gap-2">
        <button className={compactPrimaryButtonClass} disabled={draft.pending || draft.unknown} onClick={() => void owner.save(draft.identity)}>{draft.pending ? "保存中…" : "保存"}</button>
        <button className={compactTextButtonClass} disabled={draft.pending} onClick={() => {
          const editor = owner.editorSource.getSnapshot().find(item => item.identity === draft.identity);
          void editor?.discard();
        }}>还原</button>
        {draft.kind === "member" ? <button className={compactDangerTextButtonClass} disabled={draft.pending || draft.unknown} onClick={() => setConfirming(true)}>删除档案</button> : null}
      </div>
    </>}
    {draft.error ? <p role="alert">{draft.error}</p> : null}
    {draft.notice || draft.unknown ? <p role="status">{draft.unknown ? "操作结果待确认，未自动重试" : draft.notice}</p> : null}
    <button className={compactTextButtonClass} disabled={draft.pending} onClick={() => void owner.readDraft(draft.identity)}>重新读取</button>
    <ClientConfirmDialog open={confirming} title="删除成员档案" description="同一角色和渠道中的其他会话也将不再显示这份成员档案。"
      confirmLabel="删除" busy={draft.pending} error={draft.error} onClose={() => setConfirming(false)} onConfirm={() => {
        void owner.save(draft.identity, true).then(ok => { if (ok) setConfirming(false); });
      }} />
  </section>;
}
