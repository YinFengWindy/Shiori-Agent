import { AboutSettingsPage as SharedAboutSettingsPage } from "../../../../client/src/about/AboutSettingsPage";
import { HostUpdateCard } from "../../../../client/src/about/HostUpdateCard";
import { WindowsUpdateCard } from "../../../../client/src/about/WindowsUpdateCard";
import { ClientNotice } from "../../../../client/src/feedback/ClientNotice";
import { useHostActionsState, useInstanceState } from "../../../../client/src/instance/useInstance";
import { MascotOnStage } from "../shared/mascot/MascotOnStage";
import { useMascotEnabled } from "../shared/mascot/useMascotEnabled";
import { AboutMascot } from "./AboutMascot";
import { useDesktopInstanceOwner } from "./DesktopInstanceContext";
import { useDesktopUpdates } from "./useDesktopUpdates";
import { updatePresentation } from "./updatePresentation";

/** Decorate the current updater and keep local updates available when disconnected. */
export function AboutSettingsPage() {
  const instance = useDesktopInstanceOwner();
  const state = useInstanceState(instance);
  const actions = useHostActionsState(instance.actions);
  const mascot = useMascotEnabled();
  const card = <HostUpdateCard owner={instance} />;
  const hostUpdate = mascot ? <AboutMascot phase={state.host?.update?.phase}
    failed={Boolean(state.error || state.hostError || actions.error || state.host?.update?.error_code)}>{card}</AboutMascot> : card;
  return <MascotOnStage active={mascot}><SharedAboutSettingsPage>
    {state.connected ? hostUpdate : <LocalUpdate mascot={mascot} />}
  </SharedAboutSettingsPage></MascotOnStage>;
}

function LocalUpdate({ mascot }: { mascot: boolean }) {
  const { state, error, check, install } = useDesktopUpdates();
  const presentation = updatePresentation(state, error);
  const card = <WindowsUpdateCard label="本机更新救援" currentVersion={state?.currentVersion} latestVersion={state?.latestVersion}
    progress={state?.phase === "downloading" ? state.progress : null} status={presentation.status} actionLabel={presentation.actionLabel}
    disabled={presentation.busy || Boolean(presentation.install && !state?.latestVersion)} onAction={() => {
      if (presentation.install && state?.latestVersion) void install(state.latestVersion);
      else void check();
    }}>
    <ClientNotice tone="error" message={error ?? ""} />
  </WindowsUpdateCard>;
  return mascot ? <AboutMascot phase={state?.phase} failed={Boolean(error)}>{card}</AboutMascot> : card;
}
