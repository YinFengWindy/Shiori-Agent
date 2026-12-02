import { errorFeedback } from "@yinfengwindy/shiori-sdk/host-internal";
import { useLatestRef } from "@yinfengwindy/shiori-sdk";
import { useEffect, useEffectEvent, useRef, useState } from "react";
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
  const editor = useLatestRef({ snapshot, draft, savePhase });
  const [{ saveQueue, invalidateRead, beginRead }] = useState(() => {
    // The persistence owner shares read invalidation with its save callbacks;
    // constructing it never reads or mutates a React ref.
    let readVersion = 0;
    const invalidateRead = () => { readVersion += 1; };
    const beginRead = () => {
      const version = ++readVersion;
      return () => readVersion === version;
    };
    const saveQueue = new SettingsSaveQueue({
      api: window.miraDesktop,
      onApplied: (nextSnapshot, submitted, nextDraft) => {
        invalidateRead();
        setSnapshot(nextSnapshot);
        setDraft((current) => settingsEqual(current, submitted) ? nextDraft : current);
      },
      onStatus: (phase, message, detail) => {
        if (phase === "saving") invalidateRead();
        setStatusDetail(detail ?? "");
        setSavePhase(phase);
        setStatusMessage(message);
      },
    });
    return { saveQueue, invalidateRead, beginRead };
  });

  async function loadPageData(intent: "refresh" | "discard" = "refresh") {
    const canRefresh = () => {
      const current = editor.current;
      return !saveQueue.hasPendingWork && current.savePhase === "idle"
        && (current.snapshot ? settingsEqual(current.draft, current.snapshot.formData) : current.draft === null);
    };
    if (intent === "refresh" && !canRefresh()) return;
    const isCurrentRead = beginRead();
    const ownsRead = () => isCurrentRead() && (intent === "discard" || canRefresh());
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
  }

  const refreshOnEntry = useEffectEvent(() => { void loadPageData(); });

  useEffect(() => {
    const available = activate && bridgeReady;
    const entering = available && !wasAvailable.current;
    wasAvailable.current = available;
    if (!available) { invalidateRead(); return; }
    // Re-entering a clean editor refreshes its baseline; ordinary renders do not.
    if (entering || shouldRetryFailedSettingsLoad({ bridgeReady, loadError })) refreshOnEntry();
  }, [activate, bridgeReady, loadError, invalidateRead]);
  useEffect(() => invalidateRead, [invalidateRead]);
  useEffect(() => {
    if (snapshot && draft) saveQueue.enqueue(draft, snapshot.formData);
  }, [draft, snapshot, saveQueue]);

  const updateDraft: SettingsDraftUpdater = (mutator) => {
    // Invalidate synchronously, before React commits or autosave begins. Even a
    // later successful save must not make this older read authoritative again.
    invalidateRead();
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
