import { compactGhostButtonClass } from "@yinfengwindy/shiori-sdk";
import { AboutSettingsPage as SharedAboutSettingsPage } from "../../../../client/src/about/AboutSettingsPage";
import { ClientNotice } from "../../../../client/src/feedback/ClientNotice";
import { useInstanceState } from "../../../../client/src/instance/useInstance";
import { MascotOnStage } from "../shared/mascot/MascotOnStage";
import { useMascotEnabled } from "../shared/mascot/useMascotEnabled";
import { AboutMascot } from "./AboutMascot";
import { useDesktopDiagnosticsOwner, useDesktopInstanceOwner } from "./DesktopInstanceContext";
import { useDesktopUpdates } from "./useDesktopUpdates";
import { updatePresentation } from "./updatePresentation";

/** Native decoration and disconnected local updater remain around the common About page. */
export function AboutSettingsPage() {
  const instance = useDesktopInstanceOwner(), diagnostics = useDesktopDiagnosticsOwner();
  const connected = useInstanceState(instance).connected;
  const updates = useDesktopUpdates();
  const mascotEnabled = useMascotEnabled();
  return <MascotOnStage active={mascotEnabled}>
    <SharedAboutSettingsPage instance={instance} diagnostics={diagnostics} clientVersion={updates.state?.currentVersion ?? null}
      renderUpdateCard={(card, state) => mascotEnabled ? <AboutMascot phase={connected ? state.phase : updates.state?.phase}
        failed={connected ? state.failed : Boolean(updates.error)}>{card}</AboutMascot> : card}
      nativeActions={!connected ? <LocalUpdateActions updates={updates} /> : undefined} />
  </MascotOnStage>;
}

function LocalUpdateActions({ updates }: { updates: ReturnType<typeof useDesktopUpdates> }) {
  const { state, error, check, install } = updates;
  const presentation = updatePresentation(state, error);
  return <div className="grid w-full gap-2" aria-label="本机更新救援">
    <span className="text-body-sm text-ink-secondary">本机更新 · {presentation.status}</span>
    {state?.phase === "downloading" ? <progress aria-label="本机更新下载进度" max={100} value={state.progress} /> : null}
    <button type="button" className={compactGhostButtonClass} disabled={presentation.busy || presentation.install && !state?.latestVersion} onClick={() => {
      if (presentation.install) { if (state?.latestVersion) void install(state.latestVersion); }
      else void check();
    }}>{presentation.actionLabel}</button>
    <ClientNotice tone="error" message={error ?? ""} />
  </div>;
}
