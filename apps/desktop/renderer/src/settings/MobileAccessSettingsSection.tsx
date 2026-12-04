import { RemoteAccessPage } from "../../../../client/src/access/RemoteAccessPage";
import { useDesktopAccessOwner } from "./DesktopAccessContext";
import { useRemoteAccessState } from "../../../../client/src/access/useRemoteAccess";
import { MascotOnStage, useMascotCameoAllowed } from "../shared/mascot/MascotOnStage";
import { confirmPersonaLines } from "../shared/mascot/mascotLines";
import { ConfirmDialogPersona } from "../shared/ui/ConfirmDialog";

/** Native registry adapter to the shared access page and its root-owned editor. */
export function MobileAccessSettingsSection() {
  const owner = useDesktopAccessOwner();
  const { confirmation } = useRemoteAccessState(owner);
  const line = useMascotCameoAllowed() ? confirmation?.intent.kind === "revoke" ? confirmPersonaLines.destructive : confirmPersonaLines.confirm : undefined;
  return <MascotOnStage active={Boolean(confirmation && line)}><RemoteAccessPage owner={owner} confirmationLeading={line ? <ConfirmDialogPersona line={line} /> : undefined} /></MascotOnStage>;
}
