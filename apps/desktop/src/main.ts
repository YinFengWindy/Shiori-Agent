import { resolveDesktopClientResource } from "./bridge/clientFiles.js";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { app, BrowserWindow, powerMonitor, protocol, session, shell } from "electron";
import { PluginUiResources } from "./plugins/uiResources.js";
import { pluginUiScheme } from "./plugins/uiContract.js";
import { localAssetSchemePrivileges, registerLocalAssetProtocol } from "./assets/assetProtocol.js";
import { DesktopBridgeClient } from "./bridge/bridgeClient.js";
import { NativeHostSupervisor } from "./bridge/nativeHostSupervisor.js";
import { collectNativeDiagnostics } from "./bridge/nativeHostDiagnostics.js";
import { startBridge, wireBridgeEvents } from "./bridge/bridgeLifecycle.js";
import { logDesktopDiagnostic } from "./diagnostics.js";
import {
  registerDesktopIpc,
  registerDesktopPluginDataIpc,
  registerDesktopSurfaceIpc,
  registerDesktopTrayIpc,
} from "./bridge/ipc.js";
import { DesktopSurfaceHost, surfaceSettledChannel } from "./surface/host.js";
import {
  createDesktopSurfaceWindow,
  cursorScreenPoint,
  displayIdForSurface,
  showSurfaceContextMenu,
  workAreaForSurface,
} from "./surface/window.js";
import { createPluginHostWindow } from "./pluginHost/window.js";
import { openGrantedLocalAsset } from "./assets/localAssetOpen.js";
import { LocalAssetRegistry, localAssetScheme } from "./assets/localAssetRegistry.js";
import { ensureDesktopRuntimeConfig, resolveDesktopRuntimePaths } from "./runtimePaths.js";
import { registerDesktopUpdates } from "./updater.js";
import { createDesktopMessageNotifications } from "./notifications/electron.js";
import { NotificationActivation } from "./notifications/activation.js";
import { notificationChannels } from "./notifications/contract.js";
import { windowsNotificationIdentity } from "./notifications/windowsIdentity.js";
import { desktopNotificationIcon, rendererDist } from "./paths.js";
import { createDesktopTray } from "./tray/menu.js";
import { PluginTrayRegistry } from "./tray/registry.js";
import { trayChannels } from "./tray/ipc.js";
import { createDesktopWindow, showDesktopWindow } from "./window.js";
import {
  attachDesktopWindowLifecycle,
  shouldHideDesktopWindowOnClose as shouldHideDesktopWindowOnClosePolicy,
} from "./windowLifecycle.js";
import { registerDesktopContentSecurityPolicy } from "./windowSecurity.js";
import { PluginDataStore } from "./plugins/dataStore.js";
import { surfaceRoleActivity } from "./surface/roleActivity.js";
import { startDesktopPresenceReporting } from "./presence/reporter.js";
import { createVoiceCaptureWindow } from "./voice/window.js";
import { createNativeRuntime } from "./native/runtime.js";
import { revokeNativeSessionsOnBridgeEvent } from "./native/lifecycle.js";
import type { PluginNativeSessions } from "./native/sessions.js";
import { BrowserVoiceRecorder } from "./voice/recorder.js";
import type { BridgeEvent } from "@yinfengwindy/shiori-sdk/contract";
import type { LocalAssetTransport, SurfaceSettledPayload } from "./bridge/shared.js";

// Plugin audio uses a trusted hidden renderer without requiring a DOM gesture.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
// Select the profile before acquiring its single-instance lock.
configureUserDataPath();
const windowsIdentity = process.platform === "win32" ? windowsNotificationIdentity({
  packaged: app.isPackaged,
  appPath: app.getAppPath(),
  userDataPath: app.getPath("userData"),
  executablePath: process.execPath,
  iconPath: desktopNotificationIcon,
}) : null;
if (windowsIdentity) app.setAppUserModelId(windowsIdentity.appId);
const notificationActivation = new NotificationActivation(windowsIdentity?.protocol ?? null, () => {
  const window = showOrCreateDesktopWindow();
  window.webContents.send(notificationChannels.clicked);
});
notificationActivation.handleArguments(process.argv);
const runtimePaths = resolveDesktopRuntimePaths({
  packaged: app.isPackaged,
  appPath: app.getAppPath(),
  homePath: app.getPath("home"),
  workspacePath: process.env.SHIORI_DESKTOP_WORKSPACE,
});
const bridge = new DesktopBridgeClient(runtimePaths.bridge);
// Backend reconnects inherit the same app session; new trust waits for a new app launch.
const desktopHostEpoch = randomUUID();
process.env.SHIORI_DESKTOP_APPLICATION_SESSION_ID = desktopHostEpoch;
const localAssets = new LocalAssetRegistry();
const trayLifecycleEnabled = process.platform === "win32";
const hasSingleInstanceLock = app.requestSingleInstanceLock();
let desktopWindow: BrowserWindow | null = null;
let pluginHostWindow: BrowserWindow | null = null;
let desktopTray: ReturnType<typeof createDesktopTray> | null = null;
/**
 * Tray items contributed by plugins (#181-D).
 *
 * Module scope, and created eagerly, because a plugin can contribute an item
 * from its `setup(ctx)` long before the tray itself exists — the plugin-host
 * window is created earlier in `whenReady` than the tray is, and on platforms
 * without a tray lifecycle no `Tray` is ever constructed at all.
 */
const pluginTray = new PluginTrayRegistry();
let desktopSurfaces: DesktopSurfaceHost | null = null;
let nativeSessions: PluginNativeSessions | null = null;
let voiceRecorder: BrowserVoiceRecorder | null = null;
let desktopPresenceReporting: ReturnType<typeof startDesktopPresenceReporting> | null = null;
let messageNotifications: ReturnType<typeof createDesktopMessageNotifications> | null = null;
let isQuitting = false;
let bridgeShutdownStarted = false;

if (!hasSingleInstanceLock) {
  app.quit();
}

protocol.registerSchemesAsPrivileged([
  { scheme: pluginUiScheme, privileges: { standard: true, secure: true, corsEnabled: true, supportFetchAPI: true } },
  {
    scheme: localAssetScheme,
    privileges: localAssetSchemePrivileges,
  },
]);

function configureUserDataPath(): void {
  const requestedUserDataDir = app.commandLine.getSwitchValue("shiori-user-data-dir")
    || process.env.SHIORI_DESKTOP_USER_DATA_DIR;
  if (!requestedUserDataDir) {
    return;
  }
  const userDataDir = resolve(requestedUserDataDir);
  mkdirSync(userDataDir, { recursive: true });
  app.setPath("userData", userDataDir);
}

process.on("uncaughtException", (error) => {
  logDesktopDiagnostic({
    scope: "main",
    event: "process.uncaughtException",
    payload: {
      error,
    },
  });
});

process.on("unhandledRejection", (reason) => {
  logDesktopDiagnostic({
    scope: "main",
    event: "process.unhandledRejection",
    payload: {
      reason,
    },
  });
});

app.on("child-process-gone", (_event, details) => {
  logDesktopDiagnostic({
    scope: "main",
    event: "app.child-process-gone",
    payload: {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
      serviceName: details.serviceName,
      name: details.name,
    },
  });
});

app.on("second-instance", (_event, argv) => {
  logDesktopDiagnostic({
    scope: "main",
    event: "app.second-instance",
    payload: {},
  });
  if (!notificationActivation.handleArguments(argv)) notificationActivation.requestWindow();
});

async function openLocalAttachment(value: string) {
  const result = await openGrantedLocalAsset(localAssets, value, (path) => shell.openPath(path));
  if (result.error) {
    logDesktopDiagnostic({
      scope: "main",
      event: "asset.open.failed",
      payload: { error: result.error },
    });
  }
  return result;
}

/** Publishes host events, such as lock state, for explicit ctx.hostEvents subscriptions. */
function publishDesktopEvent(method: string, payload: Record<string, unknown>): void {
  const transport: LocalAssetTransport<BridgeEvent> = {
    value: { id: `host-${method}-${Date.now()}`, type: "event", method, payload },
    assets: [],
  };
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send("desktop:event", transport);
  }
}

function requestAppQuit(): void {
  isQuitting = true;
  app.quit();
}

/** Relaunches through the same graceful quit path used by the tray. */
function relaunchDesktopApplication(): void {
  app.relaunch();
  requestAppQuit();
}


function shouldHideDesktopWindowOnClose(): boolean {
  return shouldHideDesktopWindowOnClosePolicy({
    isQuitting,
    trayLifecycleEnabled,
    // Any plugin's surface, not the pet's specifically: closing the shell must
    // not strand a desktop window the user can still see, whoever owns it.
    pluginSurfacesAlive: Boolean(desktopSurfaces?.hasAny()),
  });
}

function wireDesktopWindow(window: BrowserWindow): BrowserWindow {
  messageNotifications?.watchWindow(window);
  attachDesktopWindowLifecycle(window, {
    shouldHideOnClose: shouldHideDesktopWindowOnClose,
  });
  window.on("closed", () => {
    if (desktopWindow === window) {
      desktopWindow = null;
    }
  });
  return window;
}

function getOrCreateDesktopWindow(): BrowserWindow {
  if (desktopWindow) {
    return desktopWindow;
  }
  desktopWindow = wireDesktopWindow(createDesktopWindow({
    openLocalAttachment,
  }));
  return desktopWindow;
}

function showOrCreateDesktopWindow(): BrowserWindow {
  const window = getOrCreateDesktopWindow();
  showDesktopWindow(window);
  return window;
}

void app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  ensureDesktopRuntimeConfig(runtimePaths);
  process.env.SHIORI_DESKTOP_USER_DATA_DIR = app.getPath("userData");
  // Opaque per-plugin persistence under userData/plugin-data.
  const activePluginData = new PluginDataStore({
    directory: resolve(app.getPath("userData"), "plugin-data"),
    onError: (pluginId, operation, error) => {
      logDesktopDiagnostic({ scope: "main", event: "plugin-data.failed", payload: { pluginId, operation, error } });
    },
  });
  registerDesktopPluginDataIpc(activePluginData);
  registerDesktopTrayIpc(pluginTray);
  const activeVoiceRecorder = new BrowserVoiceRecorder(createVoiceCaptureWindow);
  voiceRecorder = activeVoiceRecorder;
  const privateWorkspaceRoot = runtimePaths.workspacePath;
  const localAssetImportsRoot = resolve(privateWorkspaceRoot, "private_runtime", "imports");
  localAssets.addTrustedRoot(privateWorkspaceRoot);
  registerDesktopContentSecurityPolicy(
    session.defaultSession.webRequest,
    process.env.SHIORI_RENDERER_DEV_SERVER_URL,
  );
  registerLocalAssetProtocol(protocol, localAssets, ref => resolveDesktopClientResource(bridge, ref));
  const pluginUiResources = new PluginUiResources(resolve(privateWorkspaceRoot, "plugins"), resolve(dirname(rendererDist), "assets"));
  protocol.handle(pluginUiScheme, (request) => pluginUiResources.load(request.url));
  const currentVersion = !app.isPackaged && process.env.SHIORI_DEV_VERSION || app.getVersion();
  const desktopUpdates = registerDesktopUpdates(app.isPackaged, currentVersion, (error) => {
    logDesktopDiagnostic({ scope: "main", event: "updater.check.failed", payload: { error } });
  });
  app.once("will-quit", () => desktopUpdates.dispose());
  if (process.platform === "win32") {
    const nativeHost = new NativeHostSupervisor({
      hostEpoch: desktopHostEpoch, updater: desktopUpdates,
      restartBackend: () => bridge.restart(), relaunchApplication: relaunchDesktopApplication,
      collectDiagnostics: () => collectNativeDiagnostics(bridge, desktopUpdates),
    });
    bridge.setNativeHost(nativeHost);
    app.once("will-quit", () => nativeHost.dispose());
  }
  // DesktopSurface (#181). No pet-specific code remains on this side: since
  // #181-C the pet's controller lives in `plugins/desktop_pet/background/` and
  // reaches these primitives over IPC like any other plugin would.
  const activeDesktopSurfaces = new DesktopSurfaceHost({
    createWindow: (key, spec) => createDesktopSurfaceWindow(key, spec, { openLocalAttachment }),
    workAreaFor: workAreaForSurface,
    displayIdFor: displayIdForSurface,
    cursorScreenPoint,
    showContextMenu: showSurfaceContextMenu,
    activateMainWindow: showOrCreateDesktopWindow,
    onLifecycle: (payload) => publishDesktopEvent("surface.lifecycle", payload),
    // Forwarded to the plugin-host renderer rather than handled here: the code
    // that decides whether a settle is worth remembering belongs to whichever
    // plugin owns the surface. Only that window is sent it — it is the only one
    // running `app.background` code, and the surface's own renderer already
    // gets its placement on `surfacePositionChannel`.
    onSettled: (key, placement, reason) => {
      if (!pluginHostWindow || pluginHostWindow.isDestroyed()) return;
      const payload: SurfaceSettledPayload = {
        pluginId: key.pluginId,
        surfaceId: key.surfaceId,
        placement,
        reason,
        displayId: activeDesktopSurfaces.displayId(key),
      };
      pluginHostWindow.webContents.send(surfaceSettledChannel, payload);
    },
  });
  desktopSurfaces = activeDesktopSurfaces;
  registerDesktopSurfaceIpc(activeDesktopSurfaces, (key, message) => {
    pluginHostWindow?.webContents.send("desktop:surface-background-message", { ...key, message });
  });
  // Dedicated hidden window for plugin `app.background` code (#226 item 1).
  // Created once here, after the surface IPC it depends on is registered but
  // before any plugin could possibly need it; destroyed in `before-quit`.
  //
  // Side effect worth knowing before touching `window-all-closed` below:
  // because this window is always alive from here to quit, Electron's
  // `window-all-closed` event (which fires only once *every* BrowserWindow
  // is gone) can no longer fire from the main window closing alone — there
  // is always at least this one left. On Windows that is invisible:
  // `trayLifecycleEnabled` is `true`, so the handler below already returns
  // early before checking window count. It would matter on Linux, where
  // `trayLifecycleEnabled` is `false` and that handler currently calls
  // `app.quit()` on this event — closing the main window would no longer
  // quit the app there. The repo only packages Windows today, so this is
  // deliberately left as-is rather than fixed; if Linux/macOS packaging
  // ever happens, this is the first place to revisit.
  pluginHostWindow = createPluginHostWindow({
    onRenderProcessGone: (details) => {
      logDesktopDiagnostic({ scope: "main", event: "plugin-host.render-process-gone", payload: details });
      // Every surface is driven from that renderer (#181-C), so they are all
      // orphaned now: frameless, always-on-top, and nothing left to close them.
      // Reclaiming them is the only thing that keeps the app usable. The
      // plugins themselves stay down until the next launch; recovering them
      // would mean restarting the window and every `setup(ctx)`, which is a
      // bigger change than this one should carry.
      activeDesktopSurfaces.destroyAll();
      // Same reasoning for the tray: every item's click handler lives in that
      // renderer, so leaving them would give the user menu entries that do
      // nothing when clicked.
      pluginTray.clear();
      nativeSessions?.revoke();
    },
  });
  const sessions = createNativeRuntime(pluginHostWindow, bridge, activeVoiceRecorder);
  nativeSessions = sessions;
  messageNotifications = createDesktopMessageNotifications({
    bridge,
    getWindow: () => desktopWindow,
    activation: notificationActivation,
    windowsIdentity,
  });
  wireBridgeEvents(bridge, localAssets, (event) => {
    messageNotifications?.handleEvent(event);
    revokeNativeSessionsOnBridgeEvent(event, (pluginId) => sessions.revoke(pluginId));
    const activity = surfaceRoleActivity(event);
    if (activity) activeDesktopSurfaces.publishActivity(activity);
  });
  // Subscribe before the first ready/snapshot, including events racing enrollment.
  void startBridge(bridge);
  // The host reports OS availability; plugins own their presentation and behavior.
  powerMonitor.on("lock-screen", () => publishDesktopEvent("system.lock-state", { locked: true }));
  powerMonitor.on("unlock-screen", () => publishDesktopEvent("system.lock-state", { locked: false }));
  desktopPresenceReporting = startDesktopPresenceReporting({
    monitor: powerMonitor,
    bridge,
    onReportFailed: (error) => {
      logDesktopDiagnostic({ scope: "main", event: "desktop-presence.report.failed", payload: { error } });
    },
  });
  registerDesktopIpc({
    bridge,
    pluginUiResources,
    localAssets,
    localAssetImportsRoot,
    openLocalAttachment,
    isMainWindowSender: sender => desktopWindow?.webContents === sender,
    isSurfaceWindow: (window) => activeDesktopSurfaces.keyForWindowId(window?.id) !== null,
    // A plugin that just left the admitted-active roster (disabled, failed,
    // or rolled back by an activation-report failure, #262) must not leave a
    // desktop surface window behind — nothing else in this process is told
    // the plugin stopped, so its window would otherwise sit there forever.
    onPluginDeactivated: (pluginId) => { sessions.revoke(pluginId); activeDesktopSurfaces.destroyAllForPlugin(pluginId); },
    // Same quit path as the tray (bridge stopped gracefully in before-quit),
    // with the next launch scheduled first.
    relaunchApp: relaunchDesktopApplication,
  });
  getOrCreateDesktopWindow();
  notificationActivation.markReady();
  if (trayLifecycleEnabled) {
    desktopTray = createDesktopTray({
      onShowWindow: () => {
        showOrCreateDesktopWindow();
      },
      onQuitRequested: requestAppQuit,
      pluginEntries: () => pluginTray.list(),
      onPluginEntryClick: (pluginId, entryId) => {
        if (!pluginHostWindow || pluginHostWindow.isDestroyed()) return;
        pluginHostWindow.webContents.send(trayChannels.entryClicked, { pluginId, entryId });
      },
    });
    // The menu follows the registry rather than being rebuilt after a click:
    // what the item should read is the contributing plugin's business, and it
    // may change without anyone touching the tray (the pet hides itself when
    // its binding disappears).
    pluginTray.onChanged(() => desktopTray?.refresh());
    // No `restore()` call here any more: the pet restores itself in its
    // `setup(ctx)` when the plugin host starts it, and tells the host what it
    // decided through its settings write.
  }
  app.on("activate", () => {
    showOrCreateDesktopWindow();
  });
}).catch((error) => {
  logDesktopDiagnostic({
    scope: "main",
    event: "app.whenReady.failed",
    payload: {
      error,
    },
  });
  app.exit(1);
});

// Since #226 this fires far less than it reads: the plugin-host window is
// created at startup and lives until quit, so "all windows closed" is no
// longer true merely because the user closed the main window. On Windows that
// is invisible — `trayLifecycleEnabled` is true, so this handler already
// returned early there. On Linux, where the tray lifecycle is off, closing the
// main window would previously have quit the app through here and now will not.
// Nothing packages Linux today; see `createPluginHostWindow`'s call site.
app.on("window-all-closed", () => {
  if (!isQuitting && trayLifecycleEnabled) {
    return;
  }
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", (event) => {
  isQuitting = true;
  desktopTray?.destroy();
  // Nulled, not just destroyed: `pluginTray.onChanged` is never unsubscribed,
  // so a late `setEntry` would otherwise call `setContextMenu` on a destroyed
  // Tray and turn a benign race into a reported failure.
  desktopTray = null;
  if (pluginHostWindow && !pluginHostWindow.isDestroyed()) {
    pluginHostWindow.destroy();
  }
  pluginHostWindow = null;
  desktopPresenceReporting?.dispose();
  desktopPresenceReporting = null;
  messageNotifications?.dispose();
  messageNotifications = null;
  nativeSessions?.revoke();
  voiceRecorder?.dispose();
  if (bridgeShutdownStarted || !bridge.isRunning()) {
    return;
  }
  event.preventDefault();
  bridgeShutdownStarted = true;
  void (async () => {
    await bridge.stop();
    app.quit();
  })();
});

export { bridge };
