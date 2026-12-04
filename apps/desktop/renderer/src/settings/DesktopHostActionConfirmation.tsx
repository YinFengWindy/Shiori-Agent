import { HostActionConfirmation } from "../../../../client/src/instance/HostActionConfirmation";
import { useHostActionsState } from "../../../../client/src/instance/useInstance";
import { MascotOnStage, useMascotCameoAllowed } from "../shared/mascot/MascotOnStage";
import { confirmPersonaLines } from "../shared/mascot/mascotLines";
import { ConfirmDialogPersona } from "../shared/ui/ConfirmDialog";
import { useDesktopInstanceOwner } from "./DesktopInstanceContext";

/** One shared host-action dialog with native decoration, never another action queue. */
export function DesktopHostActionConfirmation() {
  const { actions } = useDesktopInstanceOwner();
  const state = useHostActionsState(actions);
  const line = useMascotCameoAllowed() ? confirmPersonaLines.destructive : undefined;
  return <MascotOnStage active={Boolean(line && (state.preparing || state.preparation))}>
    <HostActionConfirmation owner={actions} leading={line ? <ConfirmDialogPersona line={line} /> : undefined} />
  </MascotOnStage>;
}
