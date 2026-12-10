import { SerialDraftQueue, autosaveDebounceMs } from "@yinfengwindy/shiori-sdk/host-internal";
import type { ClientRequest } from "../api/clientApi";
import { isUncertainClientError } from "../api/clientApi";
import type { ClientRequestMap } from "../api/requests.generated";
import type { ClientSettingsApplied } from "../api/responses.generated";
import { safeSettingsError, settingsEqual, settingsPatch } from "./settingsDraft";
import type { SettingsFormData, SettingsSavePhase, SettingsSnapshot } from "./settingsPageTypes";
import { settingsValidationError } from "./settingsValidation";

type Applied = { snapshot: SettingsSnapshot };
type Attempt = { request: ClientRequestMap["settings.apply"]; uncertain: boolean; applied?: ClientSettingsApplied };
type Options = {
  request: ClientRequest;
  onApplied(snapshot: SettingsSnapshot, submitted: SettingsFormData): void;
  onStatus(phase: SettingsSavePhase, message: string): void;
};

/** One serial settings transaction owner; unknown writes are queried, never resent. */
export class SettingsSaveQueue {
  private baseline: SettingsSnapshot | null = null;
  private attemptState: Attempt | null = null;
  private connected = false;
  private life = 0;
  private readVersion = 0;
  private core: SerialDraftQueue<SettingsFormData, Applied>;
  constructor(private readonly options: Options) { this.core = this.createCore(); }

  private createCore() {
    const life = this.life;
    return new SerialDraftQueue<SettingsFormData, Applied>({
      debounceMs: autosaveDebounceMs,
      isEqual: settingsEqual, clone: draft => structuredClone(draft),
      attempt: (draft, operationId) => this.attempt(draft, operationId, life),
      onApplied: ({ snapshot }, submitted) => {
        if (life !== this.life) return;
        this.baseline = snapshot;
        this.attemptState = null;
        this.options.onApplied(snapshot, submitted);
      },
      onStatus: (phase, message) => { if (life === this.life) this.options.onStatus(phase, message); },
    });
  }

  get hasPendingWork() { return this.core.hasPendingWork; }
  /** An undo after dispatch needs its own patch if the earlier write may have landed. */
  hasSubmittedCredential(id: string): boolean {
    const attempt = this.attemptState;
    if (!attempt || (!attempt.uncertain && !attempt.applied)) return false;
    const models = attempt.request.patch.models;
    return Boolean(models?.create?.some(model => model.id === id)
      || models?.update?.some(model => model.id === id && model.patch.credential));
  }
  /** Reads may seed only a clean queue; caller retains dirty drafts separately. */
  seed(snapshot: SettingsSnapshot) { this.baseline = snapshot; }
  setConnected(connected: boolean) { this.connected = connected; if (!connected) this.readVersion++; }
  /** Forget all secret-bearing attempts when authorization changes or the user reloads. */
  reset(snapshot: SettingsSnapshot | null = null) {
    this.life++; this.readVersion++;
    this.core.reset();
    this.attemptState = null;
    this.baseline = snapshot;
    this.core = this.createCore();
  }
  enqueue(draft: SettingsFormData, persisted: SettingsFormData) { this.core.enqueue(draft, persisted); }
  /** An acknowledged canonical draft must not become a second empty autosave. */
  settleDraft(draft: SettingsFormData, persisted: SettingsFormData) {
    if (settingsEqual(draft, persisted)) this.core.reset();
    else this.core.enqueue(draft, persisted);
  }
  retry() { this.core.retry(); }
  flush() { this.core.flush(); }

  private async attempt(draft: SettingsFormData, operationId: string, life: number) {
    const failure = (phase: "unknown" | "error" | "refresh-error", message: string, resumesAutomatically = false) =>
      ({ ok: false as const, phase, message, resumesAutomatically });
    if (!this.baseline) return failure("error", "请先加载设置。");
    if (!this.connected) return failure(this.attemptState?.applied ? "refresh-error" : "unknown", "连接已断开，请连接后确认保存结果。");
    let attempt = this.attemptState;
    if (!attempt || attempt.request.operation_id !== operationId) {
      const invalid = settingsValidationError(draft);
      if (invalid) return failure("error", invalid, true);
      const patch = settingsPatch(this.baseline, draft);
      if (!Object.keys(patch).length) return { ok: true as const, result: { snapshot: this.baseline } };
      attempt = { request: { operation_id: operationId, expected_epoch: this.baseline.epoch,
        expected_generation: this.baseline.generation, patch }, uncertain: false };
      this.attemptState = attempt;
    }
    try {
      if (!attempt.applied) {
        if (attempt.uncertain) {
          const result = await this.options.request("settings.operation", {
            operation_id: attempt.request.operation_id, expected_epoch: attempt.request.expected_epoch,
          });
          if (life !== this.life) return failure("unknown", "连接身份已改变。");
          if (!result.found) return failure("unknown", "仍无法确认保存结果，请重新加载设置后决定下一步。");
          attempt.applied = result.result;
        } else {
          // Mark before transport: a missing response may already have persisted.
          attempt.uncertain = true;
          try { attempt.applied = await this.options.request("settings.apply", attempt.request); }
          catch (error) {
            if (life !== this.life) return failure("unknown", "连接身份已改变。");
            if (!isUncertainClientError(error)) {
              attempt.uncertain = false;
              return failure("error", safeSettingsError(error, draft), true);
            }
            return failure("unknown", "暂时无法确认保存结果，请确认后继续。");
          }
        }
      }
      if (life !== this.life || !this.connected) return failure("refresh-error", "设置已保存，请连接后重新加载。");
      const readVersion = this.readVersion;
      const snapshot = await this.options.request("settings.read", {});
      if (life !== this.life || readVersion !== this.readVersion || !this.connected) return failure("refresh-error", "设置已保存，请重新加载以确认当前配置。");
      return { ok: true as const, result: { snapshot } };
    } catch (error) {
      return failure(attempt.applied ? "refresh-error" : "unknown", attempt.applied
        ? "设置已保存，但刷新失败。请重新加载以继续。" : safeSettingsError(error, draft));
    }
  }
}
