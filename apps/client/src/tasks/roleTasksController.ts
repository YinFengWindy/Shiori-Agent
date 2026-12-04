import { errorMessage } from "@yinfengwindy/shiori-sdk";
import type { ClientApplicationServices } from "../application/ClientApplication";
import type { ClientRoleTask } from "../api/responses.generated";
import { isUncertainClientError } from "../api/clientApi";
import { taskRefKey } from "./roleTaskPanelState";

/** One visible role panel owns its reads and exact cancellation attempts. */
export function createRoleTasksController(services: ClientApplicationServices) {
  let state = {
    tasks: [] as ClientRoleTask[],
    loading: false,
    error: "",
    cancellingTaskKey: "",
    unknownTaskKeys: [] as string[],
    notice: ""
  };
  let roleId = "",
    active = false,
    connected = true,
    life = 0,
    readVersion = 0;
  let reading: Promise<void> | undefined,
    reread = false,
    timer: ReturnType<typeof setInterval> | undefined;
  const actions = new Map<string, {
    roleId: string;
    token: symbol;
    status: "pending" | "unknown"
  }>();
  const listeners = new Set<() => void>();
  let scope = services.sessions.getSnapshot().scope;
  const publish = (next: typeof state) => {
    state = next;
    listeners.forEach(fn => fn());
  };
  function showAction() {
    publish({
      ...state,
      cancellingTaskKey: [...actions].find(([, action]) => action.roleId === roleId && action.status === "pending")?.[0]
        ?? "",
      unknownTaskKeys: [...actions].filter(([, action]) => action.roleId === roleId && action.status === "unknown").map(([key]) => key)
    });
  }
  function invalidate(clear: boolean) {
    life++;
    readVersion++;
    reading = undefined;
    reread = false;
    publish({
      ...state,
      ...(clear ? {
        tasks: [],
        error: "",
        notice: ""
      } : {}),
      loading: false
    });
  }
  async function load() {
    if (!active || !connected || !roleId) return;
    if (reading) {
      reread = true;
      return reading;
    }
    const ticket = life,
      version = ++readVersion,
      role = roleId;
    publish({ ...state, loading: true });
    const work = (async () => {
      try {
        const result = await services.request("roles.tasks.list", { role_id: role });
        if (ticket !== life || version !== readVersion) return;
        if (result.tasks.some(task => task.role_id !== role)) throw new Error("任务角色不匹配");
        publish({
          ...state,
          tasks: result.tasks,
          error: ""
        });
      } catch (error) {
        if (ticket === life) publish({ ...state, error: errorMessage(error) });
      }
      finally {
        if (ticket === life && version === readVersion) publish({ ...state, loading: false });
      }
    })();
    reading = work;
    await work;
    if (reading !== work) return;
    reading = undefined;
    if (reread) {
      reread = false;
      void load();
    }
  }
  function setVisible(nextRoleId: string, enabled: boolean) {
    if (roleId === nextRoleId && active === enabled) return;
    if (timer) clearInterval(timer);
    invalidate(roleId !== nextRoleId);
    roleId = nextRoleId;
    active = enabled;
    showAction();
    if (active && roleId) {
      void load();
      timer = setInterval(() => {
        void load();
      }, 3000);
    }
  }
  const off = services.subscribeEvents(notification => {
    if (notification.type === "revoked") {
      connected = false;
      actions.clear();
      invalidate(true);
      showAction();
      return;
    }
    if (notification.type === "disconnected") {
      for (const action of actions.values()) action.status = "unknown";
      connected = false;
      invalidate(true);
      showAction();
      return;
    }
    if (notification.type === "resync") {
      connected = true;
      invalidate(false);
      void load();
      return;
    }
    const event = notification.event;
    if ((event.method === "roles.tasks.updated" && event.payload.role_id === roleId)
      || event.method === "runtime.applied") void load();
  });
  const offScope = services.sessions.subscribe(() => {
    const next = services.sessions.getSnapshot().scope;
    if (next !== scope) {
      scope = next;
      actions.clear();
      invalidate(true);
      showAction();
    }
  });
  return {
    getSnapshot: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    setVisible,
    refresh: load,
    clearError() {
      publish({ ...state, error: "" });
    },
    async cancel(task: ClientRoleTask) {
      const ref = task.task_ref,
        key = taskRefKey(ref);
      if (actions.get(key)?.status === "unknown") {
        publish({ ...state, error: "取消结果待确认，未自动重试" });
        return false;
      }
      if (!connected || task.role_id !== roleId || ref.kind !== "subagent" || !task.cancellable
        || state.cancellingTaskKey
        || actions.has(key)) return false;
      const role = roleId,
        token = Symbol();
      actions.set(key, {
        roleId: role,
        token,
        status: "pending"
      });
      const current = () => actions.get(key)?.token === token && actions.get(key)?.status === "pending";
      publish({
        ...state,
        cancellingTaskKey: key,
        error: "",
        notice: ""
      });
      try {
        const result = await services.request("roles.tasks.cancel", { role_id: role, task_ref: ref });
        if (!current()) return false;
        if (taskRefKey(result.task_ref) !== key || result.tasks.some(item => item.role_id !== role)) throw new Error("取消结果与任务不匹配");
        if (roleId === role) publish({
          ...state,
          tasks: result.tasks,
          notice: result.status === "cancellation_requested" ? "已请求取消，等待任务结束" : "任务已结束"
        });
        return true;
      } catch (error) {
        if (current()) {
          if (isUncertainClientError(error)) actions.set(key, {
            roleId: role,
            token,
            status: "unknown"
          });
          if (roleId === role) publish({
            ...state,
            error: actions.get(key)?.status === "unknown" ? "取消结果待确认，请刷新任务状态" : errorMessage(error)
          });
        }
        return false;
      } finally {
        if (actions.get(key)?.token === token) {
          if (current()) actions.delete(key);
          showAction();
          if (roleId === role) void load();
        }
      }
    },
    dispose() {
      off();
      offScope();
      if (timer) clearInterval(timer);
      actions.clear();
      invalidate(true);
    },
  };
}
