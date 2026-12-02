import { errorFeedback } from "@yinfengwindy/shiori-sdk/host-internal";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SettingsFormData, SettingsSnapshot } from "../shared/types";
import { cloneSettings, loadSettingsPageData, settingsEqual, shouldRetryFailedSettingsLoad } from "./settingsPersistence";
import type { SettingsDraftUpdater, SettingsSavePhase } from "./settingsPageTypes";
import { SettingsSaveQueue } from "./settingsSaveQueue";

type UseSettingsPageControllerArgs = { bridgeReady: boolean; activate: boolean };

/** Assembles the settings snapshot, editable draft, and transaction queue. */
export function useSettingsPageController({ bridgeReady, activate }: UseSettingsPageControllerArgs) {
  const wasAvailable = useRef(false);
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null);
  const [draft, setDraft] = useState<SettingsFormData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loadDetail, setLoadDetail] = useState("");
  const [statusDetail, setStatusDetail] = useState("");
  const [savePhase, setSavePhase] = useState<SettingsSavePhase>("idle");
  const [statusMessage, setStatusMessage] = useState("");
  const loadRequestIdRef = useRef(0);
  const editor = useLatestRef({ snapshot, draft, savePhase });
  const [saveQueue] = useState(() => new SettingsSaveQueue({
    api: window.miraDesktop,
    onApplied: (nextSnapshot, submitted, nextDraft) => {
      loadRequestIdRef.current += 1;
      setSnapshot(nextSnapshot);
      setDraft((current) => settingsEqual(current, submitted) ? nextDraft : current);
    },
    onStatus: (phase, message, detail) => {
      if (phase === "saving") loadRequestIdRef.current += 1;
      setStatusDetail(detail ?? "");
      setSavePhase(phase);
      setStatusMessage(message);
    },
  }));

  const loadPageData = useCallback(async (intent: "refresh" | "discard" = "refresh") => {
    const canRefresh = () => {
      const current = editor.current;
      return !saveQueue.hasPendingWork && current.savePhase === "idle"
        && (current.snapshot ? settingsEqual(current.draft, current.snapshot.formData) : current.draft === null);
    };
    if (intent === "refresh" && !canRefresh()) return;
    const requestId = ++loadRequestIdRef.current;
    const ownsRead = () => loadRequestIdRef.current === requestId && (intent === "discard" || canRefresh());
    try {
      const loaded = await loadSettingsPageData(window.miraDesktop);
      if (!ownsRead()) return;
      saveQueue.reset(loaded.snapshot.generation);
      setSnapshot(loaded.snapshot);
      setDraft(cloneSettings(loaded.snapshot.formData));
      setLoadError("");
      setLoadDetail("");
      setSavePhase("idle");
      setStatusMessage("");
      setStatusDetail("");
    } catch (error) {
      if (!ownsRead()) return;
      const failure = errorFeedback(error, "设置读取失败，请重新加载");
      setLoadError(failure.message);
      setLoadDetail(failure.detail);
    }
  }, [editor, saveQueue]);

  useEffect(() => {
    const available = activate && bridgeReady;
    const entering = available && !wasAvailable.current;
    wasAvailable.current = available;
    if (!available) { loadRequestIdRef.current += 1; return; }
    // Re-entering a clean editor refreshes its baseline; ordinary renders do not.
    if (entering || shouldRetryFailedSettingsLoad({ bridgeReady, loadError })) void loadPageData();
  }, [activate, bridgeReady, loadError, loadPageData]);
  useEffect(() => () => { loadRequestIdRef.current += 1; }, []);
  useEffect(() => {
    if (snapshot && draft) saveQueue.enqueue(draft, snapshot.formData);
  }, [draft, snapshot, saveQueue]);

  const updateDraft: SettingsDraftUpdater = (mutator) => {
    // Invalidate synchronously, before React commits or autosave begins. Even a
    // later successful save must not make this older read authoritative again.
    loadRequestIdRef.current += 1;
    setDraft((current) => {
      if (!current) return current;
      const next = mutator(cloneSettings(current));
      return settingsEqual(current, next) ? current : next;
    });
  };

  return {
    draft, loadError, loadDetail, savePhase, statusMessage, statusDetail, updateDraft,
    retrySave: () => saveQueue.retry(),
    reloadSettings: () => void loadPageData("discard"),
  };
}

/** Root-owned settings editing session, retained while its view is unmounted. */
export type SettingsPageController = ReturnType<typeof useSettingsPageController>;
