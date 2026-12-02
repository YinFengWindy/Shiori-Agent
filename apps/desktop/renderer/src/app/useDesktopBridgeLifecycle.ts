import type { ClientRole as RoleRecord } from "../../../../client/src/api/responses.generated";
import { startTransition, useCallback, useEffect, useState } from "react";
import { refreshPluginEnabledState } from "../plugins/pluginEnabledStateStore";
import { useLatestRef, type SessionPayload, errorMessage } from "@yinfengwindy/shiori-sdk";
import { type NavigationEntry } from "./appState";
import { shouldProcessDesktopBridgeEventSynchronously } from "./desktopBridgeEventPriority";
import type { FeedbackReporter } from "../shared/feedback/feedbackStore";

type UseDesktopBridgeLifecycleArgs = {
  receiveChatEvent: (event: import("../../../../client/src/session/types").ChatEvent) => boolean;
  resetSharedChat: () => void;
  connectSharedChat: (connection: { connectionId: string; epoch: string }) => void;
  activeRoleId: string;
  activeIllustration: string;
  setActiveRoleId: React.Dispatch<React.SetStateAction<string>>;
  setActiveIllustration: React.Dispatch<React.SetStateAction<string>>;
  setHealth: React.Dispatch<React.SetStateAction<string>>;
  /** The latest bridge failure reason, shown by the offline banner; cleared once the bridge is healthy. */
  setBridgeError: React.Dispatch<React.SetStateAction<string>>;
  feedback: FeedbackReporter;
  healthRef: React.MutableRefObject<string>;
  setWindowMaximized: React.Dispatch<React.SetStateAction<boolean>>;
  setWindowVisible: React.Dispatch<React.SetStateAction<boolean>>;
  activeRoleIdRef: React.MutableRefObject<string>;
  activeSession: SessionPayload | null;
  roles: RoleRecord[];
  chooseIllustration: (role: RoleRecord | null, session: SessionPayload | null, fallbackIllustration: string) => string;
  loadRolesFromBridge: () => Promise<RoleRecord[] | null>;
  openRole: (roleId: string, roleOverride?: RoleRecord | null, options?: { recordHistory?: boolean }) => Promise<boolean>;
  buildNavigationEntry: (view: { kind: "chat" }, roleId?: string) => NavigationEntry;
  pushNavigationEntry: (entry: NavigationEntry) => void;
};

/** Owns bridge events, persisted desktop shell state, and first-load refresh flow. */
export function useDesktopBridgeLifecycle({
  receiveChatEvent,
  resetSharedChat,
  connectSharedChat,
  activeRoleId,
  activeIllustration,
  setActiveRoleId,
  setActiveIllustration,
  setHealth,
  setBridgeError,
  feedback,
  healthRef,
  setWindowMaximized,
  setWindowVisible,
  activeRoleIdRef,
  activeSession,
  roles,
  chooseIllustration,
  loadRolesFromBridge,
  openRole,
  buildNavigationEntry,
  pushNavigationEntry,
}: UseDesktopBridgeLifecycleArgs) {
  const [ready, setReady] = useState(false);
  const callbacksRef = useLatestRef({
    receiveChatEvent, resetSharedChat, connectSharedChat,
    buildNavigationEntry,
    chooseIllustration,
    loadRolesFromBridge,
    openRole,
    pushNavigationEntry,
  });

  useEffect(() => {
    const role = roles.find(item => item.id === activeRoleId) ?? null;
    if (!role || !activeSession) return;
    setActiveIllustration(current => callbacksRef.current.chooseIllustration(role, activeSession, current));
  }, [activeRoleId, activeSession, callbacksRef, roles, setActiveIllustration]);

  const reportPluginStateError = useCallback((error: unknown) => {
    feedback.error(`插件状态刷新失败：${errorMessage(error, { includeDetail: true })}`);
  }, [feedback]);

  /**
   * Re-reads health, the plugin roster and roles, then reopens the active role.
   * Returns whether the bridge answered, so callers can tell a recovery apart
   * from a still-offline bridge.
   */
  const refreshBridge = useCallback(async (): Promise<boolean> => {
    setReady(false);
    setHealth("connecting");
    const res = await window.miraDesktop.invoke({
      method: "health",
      payload: {},
    });
    if (res.error) {
      setHealth("offline");
      setBridgeError(errorMessage(res.error, { includeDetail: true }));
      return false;
    }
    setHealth("online");
    setBridgeError("");
    void refreshPluginEnabledState().catch(reportPluginStateError);
    const nextRoles = await callbacksRef.current.loadRolesFromBridge();
    if (!nextRoles) {
      return true;
    }
    const currentRoleId = activeRoleIdRef.current;
    if (currentRoleId) {
      const activeRole = nextRoles.find((item) => item.id === currentRoleId) ?? null;
      if (activeRole) {
        await callbacksRef.current.openRole(activeRole.id, activeRole, { recordHistory: false });
      } else if (nextRoles[0]) {
        await callbacksRef.current.openRole(nextRoles[0].id, nextRoles[0], { recordHistory: false });
      } else {
        setActiveRoleId("");
        setActiveIllustration("");
      }
    } else if (nextRoles[0]) {
      await callbacksRef.current.openRole(nextRoles[0].id, nextRoles[0], { recordHistory: false });
    }
    setReady(true);
    return true;
  }, [activeRoleIdRef, callbacksRef, reportPluginStateError, setActiveIllustration, setActiveRoleId, setBridgeError, setHealth]);

  const restartBridge = useCallback(async (): Promise<void> => {
    setHealth("connecting");
    const result = await window.miraDesktop.restartBridge();
    if (!result.ok) {
      setHealth("offline");
      setBridgeError(result.lastError || "连接桥重启失败");
      feedback.error("重新连接失败，请稍后再试");
      return;
    }
    if (await refreshBridge()) feedback.success("连接已恢复", { persona: "bridgeRecovered" });
  }, [feedback, refreshBridge, setBridgeError, setHealth]);

  useEffect(() => {
    const savedRoleId = window.localStorage.getItem("miraDesktop.activeRoleId") ?? "";
    const savedIllustration = window.localStorage.getItem("miraDesktop.activeIllustration") ?? "";
    if (savedRoleId) {
      setActiveRoleId(savedRoleId);
    }
    if (savedIllustration) {
      setActiveIllustration(savedIllustration);
    }
  }, [setActiveRoleId, setActiveIllustration]);

  useEffect(() => {
    if (activeRoleId) {
      window.localStorage.setItem("miraDesktop.activeRoleId", activeRoleId);
    } else {
      window.localStorage.removeItem("miraDesktop.activeRoleId");
    }
  }, [activeRoleId]);

  useEffect(() => {
    if (activeIllustration) {
      window.localStorage.setItem("miraDesktop.activeIllustration", activeIllustration);
    } else {
      window.localStorage.removeItem("miraDesktop.activeIllustration");
    }
  }, [activeIllustration]);

  useEffect(() => {
    const offEvents = window.miraDesktop.onEvent((event) => {
      const callbacks = callbacksRef.current;
      const processEvent = () => {
        if (event.method === "window.state") {
          setWindowMaximized(Boolean(event.payload.isMaximized));
          setWindowVisible(Boolean(event.payload.isVisible));
          return;
        }

        if (event.method === "bridge.exit") {
          callbacks.resetSharedChat();
          setHealth("offline");
          setBridgeError(String(event.payload.message ?? "bridge exited"));
          return;
        }

        // The main process restarts an exited bridge on the next request
        // (any invoke, e.g. the title bar's refresh) and announces it here.
        // Only an offline renderer needs to reload: a restart it drives itself
        // (`restartBridge`, `refreshBridge`, first load) is already
        // "connecting" and reloads on its own when the request returns.
        if (event.method === "bridge.ready") {
          const { connection_id: connectionId, epoch } = event.payload;
          if (typeof connectionId === "string" && typeof epoch === "string") {
            callbacks.connectSharedChat({ connectionId, epoch });
          }
          if (healthRef.current !== "offline") return;
          void refreshBridge().then((recovered) => {
            if (recovered) feedback.success("连接已恢复", { persona: "bridgeRecovered" });
          });
          return;
        }

        // A plugin reloaded within the current runtime re-reports its renderer
        // entries through this refresh; roles and other plugins are untouched.
        if (event.method === "plugins.changed" || event.method === "plugins.reloaded") {
          void refreshPluginEnabledState().catch(reportPluginStateError);
          return;
        }

        if (event.method === "runtime.applied") {
          void refreshPluginEnabledState().catch(reportPluginStateError);
          void callbacks.loadRolesFromBridge().catch((error: unknown) => {
            feedback.error(`角色列表加载失败：${errorMessage(error, { includeDetail: true })}`);
          });
          return;
        }

        callbacks.receiveChatEvent(event);
      };

      if (shouldProcessDesktopBridgeEventSynchronously(event.method)) {
        processEvent();
        return;
      }
      startTransition(processEvent);
    });
    return () => {
      offEvents();
    };
  }, [
    activeRoleIdRef,
    callbacksRef,
    feedback,
    healthRef,
    refreshBridge,
    reportPluginStateError,
    setActiveIllustration,
    setBridgeError,
    setHealth,
    setWindowMaximized,
    setWindowVisible,
  ]);

  useEffect(() => {
    let cancelled = false;

    async function load(): Promise<void> {
      const currentWindowState = await window.miraDesktop.windowState();
      if (cancelled) return;
      setWindowMaximized(currentWindowState.isMaximized);
      setWindowVisible(currentWindowState.isVisible);

      const bridgeStatus = await window.miraDesktop.bridgeStatus();
      if (cancelled) return;
      if (bridgeStatus.connection) {
        callbacksRef.current.connectSharedChat({
          connectionId: bridgeStatus.connection.connection_id, epoch: bridgeStatus.connection.epoch,
        });
      }
      if (!bridgeStatus.running && bridgeStatus.lastError) {
        setHealth("offline");
        setBridgeError(bridgeStatus.lastError);
        return;
      }
      const healthRes = await window.miraDesktop.invoke({
        method: "health",
        payload: {},
      });
      if (cancelled) return;
      if (healthRes.error) {
        setHealth("offline");
        setBridgeError(errorMessage(healthRes.error, { includeDetail: true }));
        return;
      }
      setHealth("online");
      setBridgeError("");

      const nextRoles = await callbacksRef.current.loadRolesFromBridge();
      if (cancelled || !nextRoles) {
        return;
      }
      const preferredRoleId =
        nextRoles.find((item) => item.id === activeRoleIdRef.current)?.id
        ?? nextRoles.find((item) => item.id === window.localStorage.getItem("miraDesktop.activeRoleId"))?.id
        ?? nextRoles[0]?.id;
      if (preferredRoleId) {
        const preferredRole = nextRoles.find((item) => item.id === preferredRoleId) ?? null;
        await callbacksRef.current.openRole(preferredRoleId, preferredRole, { recordHistory: false });
      }
      if (cancelled) return;
      callbacksRef.current.pushNavigationEntry(
        callbacksRef.current.buildNavigationEntry({ kind: "chat" }, preferredRoleId ?? ""),
      );
      setReady(true);
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [
    activeRoleIdRef,
    callbacksRef,
    setBridgeError,
    setHealth,
    setWindowMaximized,
    setWindowVisible,
  ]);

  return {
    ready,
    refreshBridge,
    restartBridge,
  };
}
