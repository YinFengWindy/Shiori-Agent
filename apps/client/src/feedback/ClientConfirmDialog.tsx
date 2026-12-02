import React, { useState, type ReactNode } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { ghostButtonClass, type HostConfirmDialogProps } from "@yinfengwindy/shiori-sdk";
import { dangerButtonClass, primaryButtonClass, dialogBackdropClass } from "../shared/styles";
import { ClientNotice } from "./ClientNotice";

/** Shared accessible confirmation; shell decoration remains an ordinary slot. */
export type ClientConfirmDialogProps = Omit<HostConfirmDialogProps, "persona"> & { leading?: ReactNode };

/** Retain closing content and prevent dismissal while an accepted action runs. */
export function ClientConfirmDialog({ open, title, description, confirmLabel, children, busy = false, confirmDisabled = false, busyLabel = "删除中...", cancelLabel = "取消", error = "", destructive = true, leading, finalFocus, onClose, onConfirm }: ClientConfirmDialogProps) {
  const [shown, setShown] = useState({ title, description, children, leading });
  if (open && (shown.title !== title || shown.description !== description || shown.children !== children || shown.leading !== leading)) setShown({ title, description, children, leading });
  const content = open ? { title, description, children, leading } : shown;
  return <Dialog.Root open={open} onOpenChange={next => { if (!next && !busy) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className={dialogBackdropClass} />
      <Dialog.Popup finalFocus={finalFocus} className="confirm-dialog motion-dialog fixed left-1/2 top-1/2 z-50 grid w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl border border-line bg-surface p-6 shadow-panel">
        <Dialog.Title className="font-display text-title font-semibold text-ink">{content.title}</Dialog.Title>
        {content.leading}
        {content.children}
        <Dialog.Description className="text-body text-ink-secondary">{content.description}</Dialog.Description>
        <ClientNotice message={error} tone="error" />
        <div className="flex justify-end gap-3">
          <button type="button" className={ghostButtonClass} disabled={busy} onClick={onClose}>{cancelLabel}</button>
          <button type="button" className={destructive ? dangerButtonClass : primaryButtonClass} disabled={busy || confirmDisabled} onClick={onConfirm}>{busy ? busyLabel : confirmLabel}</button>
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
