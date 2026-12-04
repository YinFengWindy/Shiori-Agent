import { PluginPackageDialogs } from "../../../../client/src/plugins/PluginPackageDialogs";
import { usePluginPackageState } from "../../../../client/src/plugins/usePluginPackage";
import { MascotOnStage, useMascotCameoAllowed } from "../shared/mascot/MascotOnStage";
import { confirmPersonaLines } from "../shared/mascot/mascotLines";
import { ConfirmDialogPersona } from "../shared/ui/ConfirmDialog";
import { useDesktopPluginOwners } from "./DesktopPluginManagementContext";

/** Native presentation around the single root package confirmation owner. */
export function DesktopPluginPackageDialogs() {
  const { packages } = useDesktopPluginOwners(), state = usePluginPackageState(packages);
  const line = useMascotCameoAllowed() ? state.uninstall ? confirmPersonaLines.uninstallPlugin
    : state.draft?.preview?.action === "update" ? confirmPersonaLines.updatePlugin : confirmPersonaLines.installPlugin : undefined;
  return <MascotOnStage active={Boolean(line && (state.draft || state.uninstall))}>
    <PluginPackageDialogs owner={packages} leading={line ? <ConfirmDialogPersona line={line} /> : undefined} />
  </MascotOnStage>;
}
