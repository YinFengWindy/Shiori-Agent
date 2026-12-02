import type {
  BridgeEvent,
  NativeFilePathPickerOptions,
  NativeFilePickerOptions,
  PluginBackgroundSettled,
  SurfaceCreateResult,
  SurfaceInteractionTarget,
  SurfaceHandle,
  SurfacePlacement,
  SurfaceSpec,
} from "@yinfengwindy/shiori-sdk/contract";

export type BridgeRequest = {
  id: string;
  method: string;
  payload: Record<string, unknown>;
  /** Optional caller-owned deadline, consumed locally by the bridge transport. */
  timeoutMs?: number;
};

/** A settle reported to the owning plugin's `app.background` code, before the plugin-host filters it by owner. */
export type SurfaceSettledPayload = PluginBackgroundSettled & {
  pluginId: string;
  surfaceId: string;
};

/**
 * Creates and addresses plugin-owned desktop windows by name.
 *
 * A surface renderer cannot create its own window, so creation comes from
 * code already running in the main window — a plugin's `nav.page` or
 * `settings.section` from #179.
 */
export type DesktopSurfacesApi = {
  /** Declare interaction independently of private retained payloads. */
  setInteraction(pluginId: string, surfaceId: string, target: SurfaceInteractionTarget | null): void;
  create(
    pluginId: string,
    surfaceId: string,
    spec: SurfaceSpec,
    anchor: { x: number; y: number },
  ): Promise<SurfaceCreateResult>;
  destroy(pluginId: string, surfaceId: string): Promise<void>;
  show(pluginId: string, surfaceId: string): void;
  hide(pluginId: string, surfaceId: string): void;
  workArea(pluginId: string, surfaceId: string): Promise<SurfacePlacement["workArea"]>;
  setPosition(pluginId: string, surfaceId: string, position: { x: number; y: number }): void;
  moveTo(pluginId: string, surfaceId: string, position: { x: number; y: number }, durationMs: number): void;
  /** Relays a transient payload to the surface renderer, delivered on `onMessage`. */
  post(pluginId: string, surfaceId: string, message: unknown): void;
  /**
   * Sets the surface's retained state, replayed whenever its renderer reports
   * ready. Use this for anything the surface must still be showing after a
   * reload; use `post` for one-shot events.
   */
  setState(pluginId: string, surfaceId: string, state: unknown): void;
};

export type BridgeResponse = {
  id: string;
  type: "response";
  method: string;
  payload: Record<string, unknown>;
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  } | null;
};

export type VoiceInputDevice = {
  deviceId: string;
  label: string;
};

export type VoiceCaptureCommand =
  | "stop"
  | "cancel"
  | { command: "start"; deviceId?: string }
  | { command: "list-devices" };

/** Commands sent from the main process to the hidden voice playback surface. */
export type VoicePlaybackCommand =
  | { command: "play"; id: string; audioBase64: string; format: "mp3" | "wav" }
  | { command: "cancel" };

/** Editable model registration persisted in config.toml. */
export type ModelRegistrationFormData = {
  id: string;
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  effort: "none" | "low" | "high" | "max";
  /** Required for conversation; empty only for an incomplete draft. */
  modelContextWindow?: number | null;
  /** Optional auto compaction trigger, below the window; empty uses the global ratio. */
  modelAutoCompactTokenLimit?: number | null;
};

export type SettingsFormData = {
  models: {
    registrations: ModelRegistrationFormData[];
  };
  advanced: {
    maxTokens: number;
    maxIterations: number;
    devMode: boolean;
    streamingEnabled: boolean;
    memoryWindow: number;
    /** Completed original turns preferred after compaction; zero protects only the current turn. */
    compactionRetainedTurns?: number;
    /** Maximum tokens in the normalized working summary. Defaults to 2000. */
    summaryTokenLimit?: number;
    searchEnabled: boolean;
    spawnEnabled: boolean;
    /** Preserves the core scene observation switch across unrelated settings saves. */
    sceneObservationEnabled?: boolean;
    /** Input-budget policy, preserved by ordinary settings saves. */
    contextTriggerRatio?: number;
    contextTargetRatio?: number;
    contextSafetyMarginTokens?: number;
  };
  pendingRoleModelUpdates?: PendingRoleModelUpdate[];
};

/** Deferred role-reference changes committed atomically with the settings. */
export type PendingRoleModelUpdate = {
  roleId: string;
  runtimeConfig: Record<string, unknown>;
};

export type SettingsSnapshot = {
  configPath: string;
  formData: SettingsFormData;
  /** Active backend version; omitted only by the local configuration reader. */
  generation?: number;
};

/** Optimistic concurrency and retry identity for a settings transaction. */
export type SettingsSaveOptions = {
  expectedGeneration?: number;
  operationId?: string;
};

/** Configuration and role-binding transaction accepted by runtime.apply. */
export type RuntimeApplyRequest = {
  /** Ordinary settings drafts preserve current plugin configuration inside the host transaction. */
  preserve_plugins?: boolean;
  /**
   * Written into preserved `[plugins.scene].observation_enabled`.
   * Omitted means the save does not touch that key.
   */
  scene_observation_enabled?: boolean;
  config_toml: string;
  expected_generation?: number;
  operation_id: string;
  role_model_updates: { role_id: string; runtime_config: Record<string, unknown> }[];
};

/** Result of applying settings to the active backend runtime. */
export type SaveSettingsResult = {
  ok: boolean;
  generation?: number;
  changed?: boolean;
  error?: NonNullable<BridgeResponse["error"]>;
};

/** Window chrome actions exposed through the preload bridge. */
export type WindowControlAction = "minimize" | "toggleMaximize" | "close";

export type WindowState = {
  isMaximized: boolean;
  isVisible: boolean;
};

export type StartAttachmentDragRequest = {
  path: string;
};

/** Opaque renderer reference to a main-process-authorized local file. */
export type LocalAssetReference = {
  path: string;
  url: string;
  kind: "image" | "audio" | "document";
};

/** Fixed non-sensitive URL used when no local asset capability is available. */
export { unavailableLocalAssetUrl } from "../assets/localAssetContract.js";

/** Carries renderer-facing data alongside authorized local asset references. */
export type LocalAssetTransport<T> = {
  value: T;
  assets: LocalAssetReference[];
};

/** Requests opening an already authorized attachment with the operating system. */
export type LocalAssetOpenRequest = {
  path?: string;
  url?: string;
};

export type LocalAssetOpenResult = {
  ok: boolean;
  error: string | null;
};

/** Result returned after attempting to open a validated external URL. */
export type ExternalLinkOpenResult = {
  ok: boolean;
  error: string | null;
};

export type RendererDiagnosticPayload = {
  kind: "error" | "unhandledrejection" | "error-boundary";
  message: string;
  stack?: string;
  componentStack?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
  details?: Record<string, unknown>;
};

export type TrayEntryClickedPayload = import("../tray/ipc.js").TrayEntryClickedPayload;

export type DesktopApi = {
  /** Native transport is available only to the actual plugin background window. */
  native: {
    open(context: import("@yinfengwindy/shiori-sdk/contract").PluginNativeContext): Promise<string>;
    call<T = void>(token: string, method: string, payload?: Record<string, unknown>): Promise<T>;
    onKey(listener: (event: { token: string; id: string; phase: "down" | "up" }) => void): () => void;
    onPlayback(listener: (event: { token: string; payload: import("@yinfengwindy/shiori-sdk/contract").NativeAudioPlaybackPayload }) => void): () => void;
  };
  onSurfaceMessage(listener: (event: { pluginId: string; surfaceId: string; message: unknown }) => void): () => void;
  /** Retains and acknowledges native notification clicks in the main window. */
  notifications: import("../notifications/contract.js").DesktopNotificationsApi;
  /** Reads and controls the Electron application update lifecycle. */
  updates: import("../updateContract.js").DesktopUpdateApi;
  /** Identifies one main-process lifetime, including renderer reloads. */
  applicationSessionId(): Promise<string>;
  invoke(request: Omit<BridgeRequest, "id">): Promise<BridgeResponse>;
  onEvent(listener: (event: BridgeEvent) => void): () => void;
  /** Host file selections expose handles, never native source paths. */
  clientFiles: {
    select(purpose: import("./clientResources.generated.js").ClientFilePolicy["purpose"]): Promise<import("../assets/clientFileSelections.js").ClientFileSelection[]>;
    import(files: File[], purpose: import("./clientResources.generated.js").ClientFilePolicy["purpose"]): Promise<import("../assets/clientFileSelections.js").ClientFileSelection[]>;
    prepare(id: string, context: { purpose: import("./clientResources.generated.js").ClientFilePolicy["purpose"]; roleId: string | null }): Promise<import("./clientResources.generated.js").ClientPreparedAttachment>;
    release(id: string): Promise<void>;
    pluginImage(ref: string): Promise<string>;
    addToRole(ref: string, roleId: string): Promise<BridgeResponse>;
    save(ref: string): Promise<boolean>;
    open(ref: string): Promise<void>;
  };
  pickImages(options?: { multiple?: boolean }): Promise<string[]>;
  /** Selects one role-card file into a temporary, non-role staging directory. */
  pickRoleCard(): Promise<string | null>;
  /** Save a previewed role-card snapshot through the native destination picker. */
  saveRoleCardExport(exportId: string): Promise<import("./roleCardExportContract.js").RoleCardExportSaveResult>;
  pickChatAttachments(options?: { multiple?: boolean }): Promise<string[]>;
  /** Imports actual local image Files through preload; grants previews only after native validation and staging. */
  importChatImages(files: File[]): Promise<string[]>;
  /** Opens an http, https, or mailto link through the operating system. */
  openExternal(url: string): Promise<ExternalLinkOpenResult>;
  /** Stages a native file selection without treating arbitrary formats as media. */
  pickFiles(options: NativeFilePickerOptions): Promise<string[]>;
  /** Returns a native file selection by original path, without copying or a media grant. */
  pickFilePaths(options: NativeFilePathPickerOptions): Promise<string[]>;
  /** Returns a natively selected or created directory, or `null` when cancelled. */
  pickDirectory(): Promise<string | null>;
  /** Resolves a previously transported local path to its opaque asset URL. */
  localAssetUrl(path: string): string;
  startAttachmentDrag(request: StartAttachmentDragRequest): void;
  reportRendererDiagnostic(payload: RendererDiagnosticPayload): void;
  /** Opens the desktop diagnostics directory selected by the main process. */
  openDiagnosticsFolder(): Promise<void>;
  bridgeStatus(): Promise<{
    running: boolean;
    lastError: string | null;
    connection?: { connection_id: string; epoch: string; client_api_version: number } | null;
  }>;
  restartBridge(): Promise<{
    ok: boolean;
    running: boolean;
    lastError: string | null;
  }>;
  /** Quits and relaunches the application; resolves false when the caller window may not do so. */
  relaunchApp(): Promise<boolean>;
  readSettings(): Promise<SettingsSnapshot>;
  saveSettings(formData: SettingsFormData, options?: SettingsSaveOptions): Promise<SaveSettingsResult>;
  /** Controls the custom frameless Electron window chrome. */
  windowControl(action: WindowControlAction): Promise<void>;
  /** Returns the current custom window state used by the frameless title bar. */
  windowState(): Promise<WindowState>;
  /** Synchronizes the desktop-pet window with the role saved by the detail form. */
  /**
   * The DesktopSurface capability (#181): plugin-owned desktop windows.
   *
   * Split in two because the two halves have different trust properties.
   * `surfaces` names the surface it acts on and is reachable from any
   * main-window code; `surface` acts on the window the caller is already
   * inside, which the host resolves from the sender rather than the payload.
   * See `src/surface/ipc.ts`.
   */
  surfaces: DesktopSurfacesApi;
  surface: SurfaceHandle;
  /**
   * Reports every surface settle to whoever is listening in this window.
   *
   * Unlike `surface.onPlacement`, which the host addresses to one surface's own
   * renderer, this is a broadcast into the plugin-host window: the listener
   * filters by `pluginId`/`surfaceId`. See `surfaceSettledChannel`.
   */
  onSurfaceSettled(listener: (settled: SurfaceSettledPayload) => void): () => void;
  /**
   * Plugin-contributed tray menu items (#181-D).
   *
   * A `Tray` is main-process-only, so a plugin's background code cannot build
   * one; it contributes an item and is told when the user picks it. Items are
   * accepted even on platforms with no tray and even before the tray exists —
   * see `tray/registry.ts`.
   */
  tray: {
    setEntry(pluginId: string, entryId: string, entry: { label: string; enabled?: boolean }): void;
    removeEntry(pluginId: string, entryId: string): void;
    /** Drops every item one plugin contributed, in one call. See `tray/registry.ts`. */
    removeAllEntries(pluginId: string): void;
    onEntryClicked(listener: (payload: TrayEntryClickedPayload) => void): () => void;
  };
  /**
   * Per-plugin persisted JSON, for background code that has no filesystem.
   *
   * Distinct from `plugin.config.*`, which is the user-editable settings form:
   * this is runtime state a plugin keeps to itself. See `plugins/dataStore.ts`.
   */
  pluginData: {
    read(pluginId: string): Promise<unknown>;
    write(pluginId: string, value: unknown): Promise<void>;
  };
  /** Subscribes to microphone commands issued by the main-process recorder. */
  onVoiceCaptureCommand(listener: (command: VoiceCaptureCommand) => void): () => void;
  /** Reports captured 16-bit PCM samples to the owning main-process recorder. */
  voiceCaptureData(samples: ArrayBuffer): void;
  /** Reports that microphone permission and capture initialization succeeded. */
  voiceCaptureReady(): void;
  /** Reports that the current capture stream has stopped. */
  voiceCaptureStopped(): void;
  /** Reports a microphone or Web Audio failure without exposing raw audio. */
  voiceCaptureError(message: string): void;
  /** Reports the sanitized input-device list from the hidden capture renderer. */
  voiceInputDevices(devices: VoiceInputDevice[]): void;
  /** Subscribes to audio playback commands issued by the main process. */
  onVoicePlaybackCommand(listener: (command: VoicePlaybackCommand) => void): () => void;
  /** Reports that one decoded audio item started playing. */
  voicePlaybackStarted(id: string): void;
  voicePlaybackLevel(id: string, amplitude: number): void;
  /** Reports that one audio item finished naturally. */
  voicePlaybackFinished(id: string): void;
  /** Reports a playback decode or device error. */
  voicePlaybackError(id: string, message: string): void;
};
