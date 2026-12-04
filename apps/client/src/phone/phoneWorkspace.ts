import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientAccount, ClientPhoneConversation, ClientPhoneMember, ClientListeningState } from "../api/responses.generated";
import type { ActiveClientEditor, ClientEditorIdentity, ClientEditorSource } from "../navigation/clientLeaveGuard";
import { isUncertainClientError } from "../api/clientApi";
import { registerResponseMedia } from "../session/protocolAdapter";
import { phoneDraftDirty, phoneDraftKey, phoneDraftValidation, type PhoneDraft, type PhoneDraftKind, type PhoneView } from "./phoneDraft";
import { readPhoneDraft, savePhoneDraft } from "./phoneDraftApi";

export type { PhoneDraft, PhoneView } from "./phoneDraft";

/** Root-lived external-conversation drafts and accepted actions survive view unmounts. */
export function createPhoneWorkspace(services: ClientApplicationServices) {
  let state = {
    roleId: "", view: { kind: "home" } as PhoneView,
    accounts: null as ClientAccount[] | null,
    conversations: null as ClientPhoneConversation[] | null,
    loading: false, error: "", lifetime: 0, drafts: [] as PhoneDraft[],
    activity: "", members: [] as ClientPhoneMember[],
    listening: null as ClientListeningState | null, infoError: "",
  };
  let connected = false, open = false, life = 0, read = 0, infoRead = 0, serial = 0;
  let draftReadSerial = 0, reconcileDrafts = false;
  let scope = services.sessions.getSnapshot().scope;
  const listeners = new Set<() => void>();
  const unknown = new Set<string>();
  const draftReads = new Map<ClientEditorIdentity, number>();
  let editors: readonly ActiveClientEditor[] = [];
  const findDraft = (identity: ClientEditorIdentity) => state.drafts.find(item => item.identity === identity);
  const protectedDraft = (draft: PhoneDraft) => phoneDraftDirty(draft) || draft.pending || draft.unknown && !draft.discarded;

  function publish(next: typeof state) {
    state = next;
    editors = state.drafts.map(draft => ({
      identity: draft.identity,
      label: draft.kind === "member" ? draft.member?.call_name || draft.senderId
        : draft.kind === "note" ? "会话备注" : draft.kind === "cap" ? "旁听设置" : "默认旁听上限",
      dirty: phoneDraftDirty(draft), pending: draft.pending, unknown: draft.unknown && !draft.discarded,
      discard() {
        const current = findDraft(draft.identity);
        if (!current) throw new Error("编辑已失效");
        if (current.pending) throw new Error("操作尚未完成");
        update(draft.identity, { fields: { ...current.baseline }, discarded: true, error: "" });
      },
    }));
    listeners.forEach(listener => listener());
  }
  function update(identity: ClientEditorIdentity, patch: Partial<PhoneDraft>) {
    publish({ ...state, drafts: state.drafts.map(item => item.identity === identity ? { ...item, ...patch } : item) });
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  const editorSource: ClientEditorSource = { getSnapshot: () => editors, subscribe };

  function retire(clear: boolean) {
    life++; read++; infoRead++; draftReads.clear();
    reconcileDrafts = !clear;
    if (clear) { unknown.clear(); open = false; }
    else for (const draft of state.drafts) if (draft.pending) unknown.add(draft.identity.key);
    publish({
      ...state, lifetime: state.lifetime + 1, accounts: null, conversations: null, loading: false,
      activity: "", members: [], listening: null, infoError: "",
      drafts: clear ? [] : state.drafts.map(draft => ({
        ...draft, pending: false, loading: false,
        unknown: draft.unknown || unknown.has(draft.identity.key),
      })),
      roleId: clear ? "" : state.roleId,
      view: clear ? { kind: "home" } : state.view,
    });
  }

  function reconcileReads() {
    // Revoke authorization-derived reads, preserving accepted actions on this connection.
    read++; infoRead++; draftReads.clear(); reconcileDrafts = true;
    publish({
      ...state, lifetime: state.lifetime + 1, accounts: null, conversations: null, loading: false,
      activity: "", members: [], listening: null, infoError: "",
      drafts: state.drafts.map(draft => ({ ...draft, loading: false })),
    });
  }

  async function refresh() {
    if (!connected || !open || !state.roleId) return;
    const ticket = life, version = ++read, roleId = state.roleId;
    publish({ ...state, loading: true, error: "" });
    try {
      const [accounts, conversations] = await Promise.all([
        services.request("accounts.list", { role_id: roleId }),
        services.request("phone.conversations.list", { role_id: roleId }),
      ]);
      if (ticket !== life || version !== read) return;
      if (accounts.accounts.some(account => account.role_id !== roleId)) throw new Error("账号角色不匹配");
      registerResponseMedia(conversations, services.resources.register);
      const externalThreads = new Set(conversations.conversations.filter(item => !item.is_user_chat).map(item => item.thread_id));
      const drafts = state.drafts.filter(draft => {
        const keep = draft.kind === "defaults" || externalThreads.has(draft.threadId);
        if (!keep && draft.pending) unknown.add(draft.identity.key);
        return keep;
      });
      const view = state.view;
      const inaccessible = "threadId" in view && !conversations.conversations.some(item => item.thread_id === view.threadId
        && item.account_id === view.accountId && !item.is_user_chat);
      if (inaccessible) infoRead++;
      publish({ ...state, accounts: accounts.accounts, conversations: conversations.conversations, drafts, error: "",
        ...(inaccessible ? { activity: "", members: [], listening: null, infoError: "" } : {}),
      });
      if (reconcileDrafts) {
        reconcileDrafts = false;
        for (const draft of drafts) void readDraft(draft.identity);
      }
      if (state.view.kind === "info") void readInfo(state.view.threadId);
    } catch (error) {
      if (ticket === life && version === read) publish({ ...state, error: errorMessage(error) });
    } finally {
      if (ticket === life && version === read) publish({ ...state, loading: false });
    }
  }

  function openDraft(kind: PhoneDraftKind, threadId = "", senderId = "") {
    if (kind !== "defaults" && !state.conversations?.some(item => item.thread_id === threadId && !item.is_user_chat)) {
      throw new Error("会话信息不可访问");
    }
    const key = phoneDraftKey(kind, state.roleId, threadId, senderId);
    const existing = state.drafts.find(item => item.identity.key === key);
    if (existing) return existing.identity;
    const identity = { key, lifetime: ++serial };
    publish({ ...state, drafts: [...state.drafts, {
      identity, kind, roleId: state.roleId, threadId, senderId,
      baseline: {}, fields: {}, pending: false, unknown: unknown.has(key), discarded: false,
      loading: true, error: "", notice: "", member: null, deleted: false,
    }] });
    void readDraft(identity);
    return identity;
  }

  function showListening(result: ClientListeningState | null) {
    const view = state.view;
    // The root snapshot survives chat/member navigation within this authorized conversation.
    if (result && "threadId" in view && view.threadId === result.thread_id
      && state.conversations?.some(item => item.thread_id === result.thread_id && item.account_id === view.accountId && !item.is_user_chat)) {
      publish({ ...state, listening: result });
    }
  }

  async function readDraft(identity: ClientEditorIdentity) {
    const draft = findDraft(identity);
    if (!draft || !connected || draft.pending) return;
    const ticket = life, version = ++draftReadSerial;
    draftReads.set(identity, version);
    const currentRead = () => ticket === life && draftReads.get(identity) === version && Boolean(findDraft(identity));
    update(identity, { loading: true, error: "" });
    try {
      const result = await readPhoneDraft(services.request, draft);
      if (!currentRead()) return;
      const current = findDraft(identity)!;
      const fields = { ...result.fields };
      for (const key of Object.keys(current.fields)) {
        if (current.fields[key] !== current.baseline[key]) fields[key] = current.fields[key];
      }
      showListening(result.listening);
      update(identity, { baseline: result.fields, fields, member: result.member, deleted: draft.kind === "member" && !result.member });
    } catch (error) {
      if (currentRead()) update(identity, { error: errorMessage(error) });
    } finally {
      if (currentRead()) update(identity, { loading: false });
    }
  }

  async function readInfo(threadId: string) {
    const view = state.view;
    if (!connected || view.kind !== "info" || view.threadId !== threadId
      || !state.conversations?.some(item => item.thread_id === threadId && item.account_id === view.accountId && !item.is_user_chat)) return;
    const ticket = life, version = ++infoRead, payload = { role_id: state.roleId, thread_id: threadId };
    const currentRead = () => ticket === life && version === infoRead && state.view === view
      && state.conversations?.some(item => item.thread_id === threadId && item.account_id === view.accountId && !item.is_user_chat);
    publish({ ...state, infoError: "" });
    try {
      const [activity, members] = await Promise.all([
        services.request("phone.conversation.activity", payload),
        services.request("phone.conversation.members", payload),
      ]);
      if (!currentRead()) return;
      if (activity.thread_id !== threadId || members.thread_id !== threadId) throw new Error("会话结果不匹配");
      publish({ ...state, activity: activity.recent_activity, members: members.members });
    } catch (error) {
      if (currentRead()) publish({ ...state, infoError: errorMessage(error) });
    }
  }

  function canWrite(draft: PhoneDraft | undefined): draft is PhoneDraft {
    return Boolean(draft && connected && (draft.kind === "defaults" || state.conversations?.some(item => item.thread_id === draft.threadId && !item.is_user_chat))
      && !draft.loading && !draft.pending && !draft.unknown && !draft.deleted
      && Object.keys(draft.baseline).length && !unknown.has(draft.identity.key));
  }
  function failWrite(identity: ClientEditorIdentity, error: unknown) {
    const uncertain = isUncertainClientError(error);
    if (uncertain) unknown.add(identity.key);
    update(identity, { unknown: uncertain, error: uncertain ? "操作结果待确认，未自动重试" : errorMessage(error) });
  }

  async function save(identity: ClientEditorIdentity, remove = false) {
    const draft = findDraft(identity);
    if (!canWrite(draft)) return false;
    const validation = phoneDraftValidation(draft);
    if (validation) { update(identity, { error: validation }); return false; }
    if (!remove && !phoneDraftDirty(draft)) return true;
    const ticket = life, submitted = { ...draft.fields };
    draftReads.delete(identity);
    update(identity, { pending: true, error: "", notice: "" });
    try {
      const result = await savePhoneDraft(services.request, draft, remove);
      if (ticket !== life || !findDraft(identity)) return false;
      const fields = { ...result.fields };
      for (const key of Object.keys(findDraft(identity)!.fields)) {
        if (findDraft(identity)!.fields[key] !== submitted[key]) fields[key] = findDraft(identity)!.fields[key];
      }
      showListening(result.listening);
      update(identity, { baseline: result.fields, fields, member: result.member, deleted: remove, notice: remove ? "已删除" : "已保存" });
      return true;
    } catch (error) {
      if (ticket === life) failWrite(identity, error);
      return false;
    } finally {
      if (ticket === life) update(identity, { pending: false });
    }
  }

  async function setListening(threadId: string, enabled: boolean) {
    const identity = openDraft("cap", threadId), draft = findDraft(identity);
    if (!canWrite(draft)) return false;
    const ticket = life;
    draftReads.delete(identity);
    update(identity, { pending: true, error: "", notice: "" });
    try {
      const result = await services.request("phone.listening.set", { role_id: draft.roleId, thread_id: threadId, enabled });
      if (ticket !== life || !findDraft(identity)) return false;
      if (result.thread_id !== threadId) throw new Error("旁听结果不匹配");
      showListening(result);
      update(identity, { notice: "已保存" });
      return true;
    } catch (error) {
      if (ticket === life) failWrite(identity, error);
      return false;
    } finally {
      if (ticket === life) update(identity, { pending: false });
    }
  }

  /** Keep every hidden child of the same conversation, but never unrelated owners. */
  function retainedEditors(next?: PhoneView) {
    return state.drafts.filter(draft => !next
      || next.kind === "settings" && draft.kind === "defaults"
      || "threadId" in next && draft.roleId === state.roleId && draft.threadId === next.threadId
    ).map(draft => draft.identity);
  }
  function closeDraftsExcept(retained: readonly ClientEditorIdentity[]) {
    if (state.drafts.some(draft => !retained.includes(draft.identity) && protectedDraft(draft))) {
      throw new Error("请先确认离开外部会话");
    }
    const drafts = state.drafts.filter(draft => retained.includes(draft.identity));
    for (const identity of draftReads.keys()) if (!drafts.some(draft => draft.identity === identity)) draftReads.delete(identity);
    publish({ ...state, drafts });
  }

  const off = services.subscribeEvents(notification => {
    if (notification.type === "revoked") { connected = false; retire(true); return; }
    if (notification.type === "disconnected") { connected = false; retire(false); return; }
    if (notification.type === "resync") {
      connected = true;
      if (notification.reason === "connection") retire(false); else reconcileReads();
      void refresh();
      return;
    }
    const event = notification.event;
    if (event.method === "accounts.updated" || event.method === "identities.updated") {
      reconcileReads();
      void refresh();
    } else if (event.method === "phone.conversation.updated" && event.payload.role_id === state.roleId || event.method === "runtime.applied") {
      void refresh();
    }
    if ((event.method === "phone.memory.updated" || event.method === "phone.listening.updated")
      && (!event.payload.role_id || event.payload.role_id === state.roleId)) {
      for (const draft of state.drafts) {
        if (!draft.pending && (!event.payload.thread_id || draft.threadId === event.payload.thread_id)) void readDraft(draft.identity);
      }
      if ("threadId" in state.view) void readInfo(state.view.threadId);
    }
  });
  const offScope = services.sessions.subscribe(() => {
    const next = services.sessions.getSnapshot().scope;
    if (next === scope) return;
    scope = next; retire(true);
  });

  return {
    getSnapshot: () => state, subscribe, editorSource, refresh, openDraft, readDraft, readInfo, save, setListening, retainedEditors,
    connect(ready: boolean) {
      if (connected === ready) return;
      connected = ready;
      if (ready) void refresh(); else retire(false);
    },
    openRole(roleId: string) {
      if (state.roleId === roleId && open) return;
      closeDraftsExcept([]);
      retire(false); open = true;
      publish({ ...state, roleId, view: { kind: "home" } });
      void refresh();
    },
    navigate(view: PhoneView) {
      closeDraftsExcept(retainedEditors(view));
      const changedThread = !("threadId" in state.view) || !("threadId" in view) || state.view.threadId !== view.threadId;
      if (changedThread) infoRead++;
      publish({ ...state, view, infoError: "", ...(changedThread ? { members: [], activity: "", listening: null } : {}) });
      if (view.kind === "settings") openDraft("defaults");
      if (view.kind === "info") {
        openDraft("note", view.threadId);
        if (state.conversations?.find(item => item.thread_id === view.threadId)?.listening_supported) openDraft("cap", view.threadId);
        void readInfo(view.threadId);
      }
      if (view.kind === "member") openDraft("member", view.threadId, view.senderId);
    },
    close() {
      closeDraftsExcept([]); open = false; retire(false);
      publish({ ...state, view: { kind: "home" } });
    },
    edit(identity: ClientEditorIdentity, key: string, value: string) {
      const draft = findDraft(identity);
      if (draft) update(identity, { fields: { ...draft.fields, [key]: value }, discarded: false });
    },
    dispose() { off(); offScope(); connected = false; retire(true); },
  };
}

/** The one real root workspace shared by both shells. */
export type PhoneWorkspaceOwner = ReturnType<typeof createPhoneWorkspace>;
