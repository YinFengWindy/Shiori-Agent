import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientAccount } from "../api/responses.generated";
import { isUncertainClientError } from "../api/clientApi";
import type { ActiveClientEditor, ClientEditorIdentity, ClientEditorSource } from "../navigation/clientLeaveGuard";
import {
  accountKey,
  accountRuleDraft,
  accountRulePatch,
  mergeAccountRuleDraft,
  type AccountRuleDraft
} from "./accountDraft";

/** Explicit creation never aliases a temporarily missing existing incarnation. */
export type AccountSelection = {
  kind: "create";
  pluginId: string
} | {
  kind: "existing";
  accountId: string;
  version: string | null
};
/** A restorable existing account incarnation; creation has no such target. */
export type AccountTarget = { accountId: string; version: string };
/** One independently retained host rule editor. */
export type AccountRuleEditor = {
  identity: ClientEditorIdentity;
  account: ClientAccount;
  draft: AccountRuleDraft;
  pending: boolean;
  unknown: boolean;
  discarded: boolean;
  error: string;
  notice: string;
  stale: boolean
};
/** Root account workspace outlives tabs/dialogs; accepted unknown actions outlive closed drafts. */
export function createAccountsController(services: ClientApplicationServices) {
  let state = {
    roleId: "",
    accounts: null as ClientAccount[] | null,
    loading: false,
    error: "",
    selected: null as AccountSelection | null,
    editors: [] as AccountRuleEditor[],
    deletion: null as ClientAccount | null,
    deleting: false,
    deletionError: "",
    deletionUnknown: false
  };
  let life = 0,
    read = 0,
    serial = 0,
    connected = false,
    scope = services.sessions.getSnapshot().scope;
  let reading: Promise<ClientAccount[] | null> | undefined,
    reread = false;
  const actions = new Map<string, "rules" | "delete">(),
    listeners = new Set<() => void>();
  let editorSnapshot: readonly ActiveClientEditor[] = [];
  const dirty = (editor: AccountRuleEditor) => Object.keys(accountRulePatch(editor.account.response_rules, editor.draft)).length > 0;
  const deletionPending = (editor: AccountRuleEditor) => state.deleting && state.deletion !== null
    && accountKey(state.deletion) === accountKey(editor.account);
  function publish(next: typeof state) {
    state = next;
    editorSnapshot = state.editors.map(editor => ({
      identity: editor.identity,
      label: editor.account.display_name || editor.account.platform_account_id,
      dirty: dirty(editor),
      pending: editor.pending || deletionPending(editor),
      unknown: editor.unknown && !editor.discarded,
      discard() {
        const current = state.editors.find(item => item.identity === editor.identity);
        if (!current) throw new Error("账号编辑已失效");
        if (current.pending || deletionPending(current)) throw new Error("账号操作尚未完成");
        updateEditor(
          current.identity,
          {
            draft: accountRuleDraft(current.account.response_rules),
            discarded: true,
            error: ""
          }
        );
      }
    }));
    listeners.forEach(fn => fn());
  }
  function updateEditor(identity: ClientEditorIdentity, patch: Partial<AccountRuleEditor>) {
    publish({
      ...state,
      editors: state.editors.map(editor => editor.identity === identity ? { ...editor, ...patch } : editor)
    });
  }
  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  };
  const editorSource: ClientEditorSource = { getSnapshot: () => editorSnapshot, subscribe };
  function accept(accounts: ClientAccount[], submitted?: {
    identity: ClientEditorIdentity;
    draft: AccountRuleDraft
  }) {
    const editors = state.editors.map(editor => {
      if (editor.account.role_id !== state.roleId) return editor;
      const account = accounts.find(item => accountKey(item) === accountKey(editor.account));
      if (!account) return { ...editor, stale: true };
      return {
        ...editor,
        account,
        stale: false,
        draft: mergeAccountRuleDraft(
          editor.draft,
          submitted?.identity === editor.identity
            ? submitted.draft
            : accountRuleDraft(editor.account.response_rules),
          accountRuleDraft(account.response_rules)
        )
      };
    });
    const selected = state.selected;
    const resolved = selected?.kind === "existing"
      ? accounts.find(account => account.id === selected.accountId
        && (selected.version === null || account.account_version === selected.version))
      : undefined;
    publish({
      ...state,
      accounts,
      editors,
      error: "",
      selected: resolved ? {
        kind: "existing",
        accountId: resolved.id,
        version: resolved.account_version
      } : selected
    });
    if (resolved) openAccount(resolved);
  }
  async function refresh(): Promise<ClientAccount[] | null> {
    if (!connected || !state.roleId) return null;
    if (reading) {
      reread = true;
      return reading;
    }
    const ticket = life,
      version = ++read,
      roleId = state.roleId;
    publish({
      ...state,
      loading: true,
      error: ""
    });
    const work = (async () => {
      try {
        const result = await services.request("accounts.list", { role_id: roleId });
        if (ticket !== life || version !== read) return null;
        if (result.accounts.some(account => account.role_id !== roleId)) throw new Error("账号角色不匹配");
        accept(result.accounts);
        return result.accounts;
      } catch (error) {
        if (ticket === life && version === read) publish({ ...state, error: errorMessage(error) });
        return null;
      }
      finally {
        if (ticket === life && version === read) publish({ ...state, loading: false });
      }
    })();
    reading = work;
    const result = await work;
    if (reading === work) {
      reading = undefined;
      if (reread) {
        reread = false;
        void refresh();
      }
    }
    return result;
  }
  function openAccount(account: ClientAccount) {
    if (account.role_id !== state.roleId) throw new Error("账号不属于当前角色");
    const key = accountKey(account),
      exists = state.editors.some(item => accountKey(item.account) === key);
    publish({
      ...state,
      selected: {
        kind: "existing",
        accountId: account.id,
        version: account.account_version
      },
      editors: exists
        ? state.editors
        : [...state.editors, {
          identity: { key, lifetime: ++serial },
          account,
          draft: accountRuleDraft(account.response_rules),
          pending: false,
          unknown: actions.has(key),
          discarded: false,
          error: "",
          notice: "",
          stale: false
        }]
    });
  }
  function openAccountTarget(target: AccountTarget) {
    publish({ ...state, selected: { kind: "existing", ...target } });
    const account = state.accounts?.find(item => item.role_id === state.roleId
      && item.id === target.accountId && item.account_version === target.version);
    if (account) openAccount(account);
  }
  function invalidateReads() {
    read++;
    reading = undefined;
    reread = false;
  }
  function invalidate(clear: boolean) {
    life++;
    invalidateReads();
    if (clear) actions.clear();
    else {
      for (const editor of state.editors) if (editor.pending) actions.set(accountKey(editor.account), "rules");
      if (state.deleting && state.deletion) actions.set(accountKey(state.deletion), "delete");
    }
    publish({
      ...state,
      accounts: clear ? null : state.accounts,
      loading: false,
      selected: clear ? null : state.selected,
      editors: clear
        ? []
        : state.editors.map(editor => ({
          ...editor,
          pending: false,
          unknown: editor.unknown || actions.has(accountKey(editor.account))
        })),
      deleting: false,
      deletion: clear ? null : state.deletion,
      deletionUnknown: Boolean(state.deletion && actions.has(accountKey(state.deletion)))
    });
  }
  const offState = services.sessions.subscribe(() => {
    const next = services.sessions.getSnapshot().scope;
    if (next !== scope) {
      scope = next;
      invalidate(true);
      actions.clear();
      if (connected) void refresh();
    }
  });
  const offEvents = services.subscribeEvents(notification => {
    if (notification.type === "revoked") {
      connected = false;
      invalidate(true);
      actions.clear();
      return;
    }
    if (notification.type === "disconnected") {
      connected = false;
      invalidate(false);
      return;
    }
    if (notification.type === "resync") {
      connected = true;
      // A gap/snapshot repairs reads on the same connection; accepted writes can still settle.
      if (notification.reason === "connection") invalidate(false);
      else invalidateReads();
      void refresh();
      return;
    }
    if (notification.event.method === "accounts.updated"
      || notification.event.method === "runtime.applied"
      || notification.event.method === "roles.updated") void refresh();
  });
  return {
    getSnapshot: () => state,
    subscribe,
    editorSource,
    refresh,
    openAccount,
    openAccountTarget,
    connect(ready: boolean) {
      if (connected === ready) return;
      connected = ready;
      if (ready) void refresh(); else invalidate(false);
    },
    openRole(roleId: string) {
      if (roleId === state.roleId) return;
      invalidate(false);
      publish({
        ...state,
        roleId,
        accounts: null,
        error: "",
        selected: null
      });
      void refresh();
    },
    retainedEditors(roleId: string) {
      return state.editors.filter(editor => editor.account.role_id === roleId).map(editor => editor.identity);
    },
    openCreate(pluginId: string) {
      publish({ ...state, selected: { kind: "create", pluginId } });
    },
    created(accountId: string) {
      publish({
        ...state, selected: {
          kind: "existing",
          accountId,
          version: null
        }
      });
      return refresh();
    },
    closeEditor(identity: ClientEditorIdentity) {
      const editor = state.editors.find(item => item.identity === identity);
      if (editor
        && (editor.pending || deletionPending(editor) || dirty(editor)
          || (editor.unknown && !editor.discarded))) throw new Error("请先确认离开账号编辑");
      publish({
        ...state,
        editors: state.editors.filter(item => item.identity !== identity),
        selected: null
      });
    },
    closeSelection() {
      publish({ ...state, selected: null });
    },
    closeRole(roleId: string) {
      const editors = state.editors.filter(editor => editor.account.role_id === roleId);
      if (editors.some(editor => editor.pending || deletionPending(editor) || dirty(editor)
        || (editor.unknown && !editor.discarded))) throw new Error("请先确认离开账号编辑");
      publish({
        ...state,
        editors: state.editors.filter(editor => editor.account.role_id !== roleId),
        selected: null
      });
    },
    updateRules(identity: ClientEditorIdentity, patch: Partial<AccountRuleDraft>) {
      const editor = state.editors.find(item => item.identity === identity);
      if (editor) updateEditor(identity, { draft: { ...editor.draft, ...patch }, discarded: false });
    },
    async saveRules(identity: ClientEditorIdentity) {
      const editor = state.editors.find(item => item.identity === identity);
      if (!editor || !connected || editor.pending || deletionPending(editor) || editor.stale
        || editor.unknown
        || actions.has(accountKey(editor.account))) return false;
      const patch = accountRulePatch(editor.account.response_rules, editor.draft);
      if (!Object.keys(patch).length) return true;
      const submitted = { ...editor.draft },
        ticket = life,
        account = editor.account,
        key = accountKey(account);
      updateEditor(identity, {
        pending: true,
        error: "",
        notice: ""
      });
      try {
        const result = await services.request(
          "accounts.rules.set",
          {
            role_id: account.role_id,
            account_id: account.id,
            account_version: account.account_version,
            patch
          }
        );
        if (ticket !== life) return false;
        const current = state.editors.find(item => item.identity === identity);
        if (!current || current.stale || accountKey(current.account) !== key) return false;
        if (accountKey(result.account) !== key) throw new Error("账号保存结果已失效");
        read++;
        reading = undefined;
        reread = false;
        accept(
          (state.accounts ?? []).map(item => accountKey(item) === key ? result.account : item),
          { identity, draft: submitted }
        );
        updateEditor(identity, { notice: "已保存" });
        await refresh();
        return true;
      } catch (error) {
        if (ticket === life) {
          const unknown = isUncertainClientError(error);
          if (unknown) actions.set(key, "rules");
          updateEditor(identity, { unknown, error: unknown ? "保存结果待确认，未自动重试" : errorMessage(error) });
        }
        return false;
      } finally {
        if (ticket === life) updateEditor(identity, { pending: false });
      }
    },
    requestDelete(account: ClientAccount) {
      publish({
        ...state,
        deletion: account,
        deletionError: "",
        deletionUnknown: actions.has(accountKey(account))
      });
    },
    cancelDelete() {
      if (!state.deleting) publish({ ...state, deletion: null });
    },
    async confirmDelete() {
      const account = state.deletion;
      if (!account || !connected || state.deleting || actions.has(accountKey(account))
        || state.editors.some(editor => accountKey(editor.account) === accountKey(account)
          && (editor.pending || editor.stale || editor.unknown))) return false;
      const key = accountKey(account),
        ticket = life;
      publish({
        ...state,
        deleting: true,
        deletionError: ""
      });
      try {
        const result = await services.request(
          "accounts.delete",
          {
            role_id: account.role_id,
            account_id: account.id,
            account_version: account.account_version
          }
        );
        if (ticket !== life) return false;
        if (result.account_id !== account.id || result.account_version !== account.account_version) throw new Error("删除结果与账号不匹配");
        publish({
          ...state,
          deletion: null,
          selected: null,
          editors: state.editors.filter(editor => accountKey(editor.account) !== key)
        });
        return true;
      } catch (error) {
        if (ticket === life) {
          const unknown = isUncertainClientError(error);
          if (unknown) actions.set(key, "delete");
          publish({
            ...state,
            deletionUnknown: unknown,
            deletionError: unknown ? "删除结果待确认，未自动重复清理" : errorMessage(error)
          });
        }
        return false;
      } finally {
        if (ticket === life) {
          publish({ ...state, deleting: false });
          await refresh();
        }
      }
    },
    dispose() {
      offEvents();
      offState();
      connected = false;
      invalidate(true);
      actions.clear();
    },
  };
}
export type AccountsController = ReturnType<typeof createAccountsController>;
