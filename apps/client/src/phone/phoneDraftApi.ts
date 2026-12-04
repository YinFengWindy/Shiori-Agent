import type { ClientRequest } from "../api/clientApi";
import type { ClientListeningState, ClientPhoneMember } from "../api/responses.generated";
import type { PhoneDraft } from "./phoneDraft";

type DraftResult = {
  fields: Record<string, string>;
  member: ClientPhoneMember | null;
  listening: ClientListeningState | null;
};

/** Read each existing phone domain through its generated public contract. */
export async function readPhoneDraft(request: ClientRequest, draft: PhoneDraft): Promise<DraftResult> {
  const payload = { role_id: draft.roleId, thread_id: draft.threadId };
  if (draft.kind === "note") {
    const result = await request("phone.conversation.note", payload);
    if (result.thread_id !== draft.threadId) throw new Error("会话结果不匹配");
    return { fields: { note: result.note }, member: null, listening: null };
  }
  if (draft.kind === "member") {
    const { member } = await request("phone.member.profile", { ...payload, sender_id: draft.senderId });
    if (member && member.sender_id !== draft.senderId) throw new Error("成员结果不匹配");
    return { fields: member ? { brief: member.brief, profile: member.profile } : {}, member, listening: null };
  }
  if (draft.kind === "cap") {
    const listening = await request("phone.listening.state", payload);
    if (listening.thread_id !== draft.threadId) throw new Error("旁听结果不匹配");
    return { fields: { cap: listening.daily_cap === null ? "" : String(listening.daily_cap) }, member: null, listening };
  }
  const result = await request("phone.listening.defaults", {});
  return { fields: { cap: String(result.default_daily_cap) }, member: null, listening: null };
}

/** Persist only edited member fields, preserving other clients' independent changes. */
export async function savePhoneDraft(request: ClientRequest, draft: PhoneDraft, remove: boolean): Promise<DraftResult> {
  const payload = { role_id: draft.roleId, thread_id: draft.threadId };
  if (draft.kind === "member") {
    if (remove) {
      const result = await request("phone.member.profile.delete", { ...payload, sender_id: draft.senderId });
      if (result.sender_id !== draft.senderId) throw new Error("成员结果不匹配");
      return { fields: {}, member: null, listening: null };
    }
    const patch = {
      ...(draft.fields.brief !== draft.baseline.brief ? { brief: draft.fields.brief } : {}),
      ...(draft.fields.profile !== draft.baseline.profile ? { profile: draft.fields.profile } : {}),
    };
    const { member } = await request("phone.member.profile.save", { ...payload, sender_id: draft.senderId, ...patch });
    if (!member || member.sender_id !== draft.senderId) throw new Error("成员档案已不存在或结果不匹配");
    return { fields: { brief: member.brief, profile: member.profile }, member, listening: null };
  }
  if (draft.kind === "note") {
    const result = await request("phone.conversation.note.save", { ...payload, note: draft.fields.note });
    if (result.thread_id !== draft.threadId) throw new Error("会话结果不匹配");
    return { fields: { note: result.note }, member: null, listening: null };
  }
  const cap = draft.fields.cap.trim() ? Number(draft.fields.cap) : null;
  if (draft.kind === "defaults") {
    if (cap === null) throw new Error("默认上限不能为空");
    const result = await request("phone.listening.defaults.save", { default_daily_cap: cap });
    return { fields: { cap: String(result.default_daily_cap) }, member: null, listening: null };
  }
  const listening = await request("phone.listening.cap.set", { ...payload, daily_cap: cap });
  if (listening.thread_id !== draft.threadId) throw new Error("旁听结果不匹配");
  return { fields: { cap: listening.daily_cap === null ? "" : String(listening.daily_cap) }, member: null, listening };
}
