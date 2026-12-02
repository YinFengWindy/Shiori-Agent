import { type HostConfirmDialogProps } from "@yinfengwindy/shiori-sdk";
import { ClientConfirmDialog } from "../../../../../client/src/feedback/ClientConfirmDialog";
import { useClientOverlay } from "../../../../../client/src/navigation/ClientNavigation";
import { MascotFaceAvatar } from "../mascot/MascotFigure";
import { MascotOnStage, useMascotCameoAllowed } from "../mascot/MascotOnStage";
import { MascotSpeechBubble } from "../mascot/MascotSpeech";
import type { MascotLine } from "../mascot/mascotLines";

/** Desktop and plugin confirmations keep their existing persona decoration. */
export type ConfirmDialogProps = Omit<HostConfirmDialogProps, "persona"> & { persona?: MascotLine };

/** Register the actual modal while the shared accessible body renders it. */
export function ConfirmDialog({ persona, ...props }: ConfirmDialogProps) {
  useClientOverlay(props.open, { dismiss: props.onClose, canDismiss: () => !props.busy });
  const lead = useMascotCameoAllowed() ? persona : undefined;
  return <MascotOnStage active={Boolean(lead)}><ClientConfirmDialog {...props} leading={lead ? (
    <div className="flex items-start gap-3" data-testid="confirm-persona" data-expression={lead.expression}>
      <MascotFaceAvatar expression={lead.expression} size="lg" />
      <MascotSpeechBubble line={lead} tail="left" className="min-w-0 flex-1" />
    </div>
  ) : undefined} /></MascotOnStage>;
}
