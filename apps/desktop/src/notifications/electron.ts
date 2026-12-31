import { app, dialog, ipcMain, Notification, powerMonitor, shell, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { join } from "node:path";
import type { EventEmitter } from "node:events";
import type { BridgeInvoker } from "../bridge/bridgeRequest.js";
import { resolveDesktopClientResource } from "../bridge/clientFiles.js";
import { logDesktopDiagnostic } from "../diagnostics.js";
import { desktopNotificationIcon } from "../paths.js";
import type { NotificationActivation } from "./activation.js";
import { notificationChannels, type NotificationViewing } from "./contract.js";
import { DesktopMessageNotifications } from "./controller.js";
import { notificationFeed } from "./feed.js";
import type { ToastHost } from "./groups.js";
import { NotificationStore } from "./store.js";
import type { WindowsNotificationIdentity } from "./windowsIdentity.js";
import { windowsToasts } from "./windowsNative.js";
import { registerWindowsNotifications } from "./windowsRegistration.js";

function validViewing(value: unknown): value is NotificationViewing {
  const validId = (id: unknown) => typeof id === "string" && id.length <= 512 && id.trim().length > 0 && !/\p{Cc}/u.test(id);
  return !!value && typeof value === "object" && "roleId" in value && "sessionKey" in value
    && validId(value.roleId) && validId(value.sessionKey);
}

// Non-Windows development hosts share the same feed and cursor logic. Never run
// this path alongside WinRT, even if Windows registration or submission fails.
function developmentToasts(click: (token: string) => void): ToastHost {
  const active = new Map<string, Notification>();
  return {
    async contains({ roleId }) { return active.has(roleId); },
    async remove({ roleId }) {
      active.get(roleId)?.close();
      active.delete(roleId);
    },
    async show({ roleId }, { title, body, token, quiet }) {
      if (quiet && !active.has(roleId)) return false;
      if (!Notification.isSupported()) throw new Error("Notifications unavailable");
      const toast = new Notification({ title, body, silent: quiet, icon: desktopNotificationIcon });
      toast.on("click", () => click(token));
      toast.on("close", () => { if (active.get(roleId) === toast) active.delete(roleId); });
      await new Promise<void>((resolve, reject) => {
        toast.once("show", () => resolve());
        toast.once("failed", () => reject(new Error("Notification failed")));
        toast.show();
      });
      active.get(roleId)?.close();
      active.set(roleId, toast);
      return true;
    },
  };
}

/** Wires the single durable consumer and main-frame-only viewing/navigation channels. */
export function createDesktopMessageNotifications(options: {
  getWindow(): BrowserWindow | null;
  bridge: BridgeInvoker & Pick<EventEmitter, "on" | "off">;
  activation: NotificationActivation;
  windowsIdentity: WindowsNotificationIdentity | null;
}) {
  const { activation, bridge, getWindow, windowsIdentity } = options;
  const { navigation } = activation;
  const onError = (error: unknown) => logDesktopDiagnostic({
    scope: "main", event: "notification.failed", payload: { error },
  });
  let registered = false;
  const toasts = windowsIdentity
    ? windowsToasts(windowsIdentity, ref => resolveDesktopClientResource(bridge, ref))
    : developmentToasts(token => controller.activate(token));

  let viewing: NotificationViewing | null = null;
  let expires = 0;
  let locked = false;
  const foreground = () => {
    const window = getWindow();
    if (locked || !window || window.isDestroyed() || !window.isVisible() || window.isMinimized() || !window.isFocused()) return false;
    const idle = powerMonitor.getSystemIdleState(60);
    return idle === "active" || idle === "idle";
  };
  const controller = new DesktopMessageNotifications({
    feed: notificationFeed(bridge),
    store: new NotificationStore(app.getPath("userData"), windowsIdentity?.appId ?? "desktop"),
    toasts: {
      ...toasts,
      show(group, content, current) {
        // A failed registration leaves this role unconsumed; retry on the next pull.
        if (windowsIdentity && !registered) {
          registerWindowsNotifications({
            identity: windowsIdentity,
            programsPath: join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs"),
            app, shortcuts: shell,
          });
          registered = true;
        }
        return toasts.show(group, content, current);
      },
    },
    isViewing: (role, key) => viewing?.roleId === role && viewing.sessionKey === key && Date.now() < expires && foreground(),
    openChat: destination => activation.openChat(destination),
    unavailable: () => {
      void dialog.showMessageBox({ type: "info", message: "这条通知对应的消息已不可用。" }).catch(onError);
    },
    onError,
  });
  const unbind = activation.bind(token => controller.activate(token));
  function trusted(event: IpcMainEvent | IpcMainInvokeEvent) {
    const window = getWindow();
    return !!window && !window.isDestroyed() && event.sender === window.webContents
      && !!event.senderFrame && event.senderFrame === event.sender.mainFrame;
  }
  const clear = () => { viewing = null; expires = 0; };
  const onViewing = (event: IpcMainEvent, value: unknown) => {
    if (!trusted(event)) return;
    if (!validViewing(value) || !foreground()) return clear();
    viewing = { roleId: value.roleId, sessionKey: value.sessionKey };
    expires = Date.now() + 15_000;
  };
  ipcMain.on(notificationChannels.viewing, onViewing);
  ipcMain.handle(notificationChannels.pending, event => trusted(event) ? navigation.getPending() : null);
  ipcMain.handle(notificationChannels.acknowledge, (event, id: unknown) => {
    if (trusted(event) && typeof id === "number" && Number.isSafeInteger(id)) navigation.acknowledge(id);
  });
  const lock = () => { locked = true; clear(); };
  const unlock = () => { locked = false; void controller.wake(true); };
  const resume = () => { clear(); void controller.wake(true); };
  const disconnect = () => { clear(); controller.disconnect(); };
  bridge.on("exit", disconnect);
  powerMonitor.on("lock-screen", lock);
  powerMonitor.on("unlock-screen", unlock);
  powerMonitor.on("suspend", clear);
  powerMonitor.on("resume", resume);
  const heartbeat = setInterval(() => { void controller.wake(); }, 30_000);
  return {
    handleEvent: (event: Parameters<typeof controller.handleEvent>[0]) => controller.handleEvent(event),
    watchWindow(window: BrowserWindow) {
      clear();
      window.on("blur", clear);
      window.on("hide", clear);
      window.on("minimize", clear);
      window.on("closed", clear);
      window.webContents.on("did-start-navigation", (details) => {
        if (details.isMainFrame && !details.isSameDocument) clear();
      });
      window.webContents.on("render-process-gone", clear);
    },
    dispose() {
      controller.dispose();
      unbind();
      clearInterval(heartbeat);
      bridge.off("exit", disconnect);
      powerMonitor.off("lock-screen", lock);
      powerMonitor.off("unlock-screen", unlock);
      powerMonitor.off("suspend", clear);
      powerMonitor.off("resume", resume);
      ipcMain.off(notificationChannels.viewing, onViewing);
      ipcMain.removeHandler(notificationChannels.pending);
      ipcMain.removeHandler(notificationChannels.acknowledge);
    },
  };
}
