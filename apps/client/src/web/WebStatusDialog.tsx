import React, { type ReactNode } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { X } from "@phosphor-icons/react";
import { iconButtonClass } from "@yinfengwindy/shiori-sdk";
import { dialogBackdropClass } from "../shared/styles";
import { useClientOverlay } from "../navigation/ClientNavigation";

/** Browser status presentation uses the same overlay stack as history and chat tools. */
export function WebStatusDialog({ open, onClose, children, title = "当前状态", description = "角色当前状态和想法" }: { open: boolean; onClose(): void; children: ReactNode; title?: string; description?: string }) {
  useClientOverlay(open, { dismiss: onClose });
  return <Dialog.Root open={open} onOpenChange={next => { if (!next) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className={dialogBackdropClass} />
      <Dialog.Popup className="motion-dialog fixed left-1/2 top-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-xl border border-line bg-surface p-4 shadow-panel">
        <header className="flex items-center justify-between gap-2 pb-3">
          <Dialog.Title className="font-display text-title-sm">{title}</Dialog.Title>
          <button type="button" className={iconButtonClass} aria-label={`关闭${title}`} onClick={onClose}><X /></button>
        </header>
        <Dialog.Description className="sr-only">{description}</Dialog.Description>
        <div className="min-h-0 overflow-y-auto">{children}</div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
