import React from "react";
import { Dialog } from "@base-ui/react/dialog";
import { X } from "@phosphor-icons/react";
import { iconButtonClass } from "@yinfengwindy/shiori-sdk";
import { dialogBackdropClass } from "../shared/styles";
import { useClientNavigationContext, type ClientEditorIdentity } from "../navigation/ClientNavigation";
import { MobileChatToolPage } from "../mobile/MobileChatToolPage";
import { PhoneWorkspace, type PhonePageProps } from "../phone/PhoneWorkspaceView";
import type { PhoneWorkspaceOwner } from "../phone/phoneWorkspace";

/** The shared phone owns Back/Escape; the browser surface only guards full close. */
export function WebPhoneDialog({ open, owner, retainedEditors, onClose }: {
  open: boolean; owner: PhoneWorkspaceOwner;
  retainedEditors(): readonly ClientEditorIdentity[]; onClose(): void;
}) {
  const navigation = useClientNavigationContext();
  const close = () => { void navigation.request({ retainedEditors: retainedEditors(), commit() { owner.close(); onClose(); } }); };
  return <Dialog.Root open={open} onOpenChange={(next, details) => {
    if (next) return;
    details.cancel();
    if (details.reason === "escape-key") void navigation.requestBack(null);
    else close();
  }}>
    <Dialog.Portal>
      <Dialog.Backdrop className={dialogBackdropClass} />
      <Dialog.Popup className="motion-dialog fixed left-1/2 top-1/2 z-50 grid h-[min(48rem,calc(100dvh-2rem))] w-[min(40rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-xl border border-line bg-surface shadow-panel">
        <header className="flex items-center justify-between border-b border-line p-3">
          <Dialog.Title className="font-display text-title-sm">角色手机</Dialog.Title>
          <Dialog.Close className={iconButtonClass} aria-label="关闭角色手机"><X /></Dialog.Close>
        </header>
        <Dialog.Description className="sr-only">角色的外部会话</Dialog.Description>
        {open ? <PhoneWorkspace owner={owner} retainedEditors={retainedEditors} onClose={onClose} /> : null}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}

function MobilePhoneFrame(props: PhonePageProps) {
  return <MobileChatToolPage {...props} className="mobile-chat-tool-phone" scroll="content" />;
}

/** Direct mobile destination. The shell's guarded route commit owns opening and closing the role. */
export function MobileChatPhonePage({ owner, retainedEditors, onBack }: {
  owner: PhoneWorkspaceOwner;
  retainedEditors(): readonly ClientEditorIdentity[];
  onBack(): void;
}) {
  return <PhoneWorkspace owner={owner} retainedEditors={retainedEditors} onClose={onBack} routeFrame={MobilePhoneFrame} />;
}
