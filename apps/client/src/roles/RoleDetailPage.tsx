import type { ClientRole as RoleRecord } from "../api/responses.generated";
import React, { useLayoutEffect, useRef, useState } from "react";
import { useRoleAssetUrl } from "./useRoleAssetUrl";
import { cx } from "@yinfengwindy/shiori-sdk";
import type { RoleFormState } from "./types";
import { RoleCapabilitiesPanel } from "./RoleCapabilitiesPanel";
import { resolveRoleCardCover } from "./roleCardState";
import { captureRoleDetailScrollTop, restoreRoleDetailScrollTop } from "./roleDetailScrollState";
import { RoleDetailHeader } from "./RoleDetailHeader";
import { selectRoleDetailSaveState } from "./roleDetailSaveState";
import type { RoleDetailTabId } from "./RoleDetailTabs";
import { RoleDetailToolbar } from "./RoleDetailToolbar";
import { RoleProfilePanel } from "./RoleProfilePanel";

/** Role editor data and actions shared across wide and mobile navigation. */
export type RoleDetailContentProps = {
  /** A shell may control the tab to restore a serialized destination. */
  activeTab?: RoleDetailTabId;
  slots?: {memory?: React.ReactNode; affection?: React.ReactNode; accounts?: React.ReactNode; capabilities?: React.ReactNode};
  activeRole: RoleRecord | null;
  bridgeReady: boolean;
  previewAvatar: string | null;
  /** The role's current mood (its chat's, else its default); empty when it has none. */
  currentMood: string;
  roleForm: RoleFormState;
  roleFormDirty: boolean;
  savingRole: boolean;
  /** Switches to the chat with this role. */
  onGoToChat: () => void;
  onOpenAssetsPage: () => void;
  /** The role's model binding changed outside the draft; the app's role snapshot must catch up. */
  onRoleModelChanged: () => void;
  onUpdateRoleForm: React.Dispatch<React.SetStateAction<RoleFormState>>;
  onResetRoleForm: () => void;
  onSaveRole: () => void;
};

/** Wide layout controls its tabs locally until the shell approves a change. */
export type RoleDetailPageProps = RoleDetailContentProps & {
  moodIllustrationUrl: string;
  onBackToList: () => void;
  /** Retain root-owned drafts and apply this entire tab change only after approval. */
  onRequestTabChange: (next: RoleDetailTabId, commit: () => void) => Promise<boolean>;
};

/** Renders the focused role archive editor: a character header over a shared draft across task tabs. */
export function RoleDetailPage({
  activeTab: controlledTab,
  slots = {},
  activeRole,
  bridgeReady,
  previewAvatar,
  currentMood,
  moodIllustrationUrl,
  roleForm,
  roleFormDirty,
  savingRole,
  onBackToList,
  onGoToChat,
  onOpenAssetsPage,
  onRoleModelChanged,
  onUpdateRoleForm,
  onResetRoleForm,
  onSaveRole,
  onRequestTabChange,
}: RoleDetailPageProps) {
  const toFileUrl = useRoleAssetUrl();
  const pageRef = useRef<HTMLElement | null>(null);
  const pendingScrollTopRef = useRef<number | null>(null);
  const [localTab, setActiveTab] = useState<RoleDetailTabId>("profile");
  const activeTab = controlledTab ?? localTab;
  const tab: RoleDetailTabId = ((activeTab === "memory" || activeTab === "affection" || activeTab === "accounts") && !slots[activeTab]) ? "profile" : activeTab;
  // The first tab appears with the page; only later switches animate in.
  const [tabSwitched, setTabSwitched] = useState(false);
  const saveState = selectRoleDetailSaveState({ dirty: roleFormDirty, saving: savingRole, bridgeReady });
  const cover = activeRole ? resolveRoleCardCover(activeRole) : "";
  const portraitUrl = moodIllustrationUrl || (cover ? toFileUrl(cover) : "");

  useLayoutEffect(() => {
    pendingScrollTopRef.current = restoreRoleDetailScrollTop(pageRef.current, pendingScrollTopRef.current);
  }, [roleForm]);

  function updateRoleForm(next: React.SetStateAction<RoleFormState>): void {
    pendingScrollTopRef.current = captureRoleDetailScrollTop(pageRef.current);
    onUpdateRoleForm(next);
  }

  const content = tab === "profile" ? (
    <RoleProfilePanel
      roleId={activeRole?.id ?? ""}
      bridgeReady={bridgeReady}
      roleForm={roleForm}
      onUpdate={updateRoleForm}
      onModelChanged={onRoleModelChanged}
    />
  ) : tab === "accounts" ? (
    slots.accounts
  ) : tab === "memory" ? (
    slots.memory
  ) : tab === "affection" ? (
    slots.affection
  ) : (
    <RoleCapabilitiesPanel extensions={slots.capabilities} roleForm={roleForm} onUpdate={updateRoleForm} />
  );

  return (
    <section ref={pageRef} className="role-detail-page scrollbar-stable relative h-full overflow-y-auto bg-gradient-app bg-fixed" data-testid="role-detail-page" data-role-page="">
      <div className="relative mx-auto flex min-h-full w-full max-w-[1120px] flex-col px-5 pb-10 pt-6 sm:px-8" data-testid="role-detail-info-card">
        <RoleDetailHeader
          activeRole={activeRole}
          previewAvatar={previewAvatar}
          portraitUrl={portraitUrl}
          currentMood={currentMood}
          roleForm={roleForm}
          onOpenAssetsPage={onOpenAssetsPage}
          onUpdate={updateRoleForm}
        />
        <RoleDetailToolbar
          activeTab={tab}
          showAffection={Boolean(slots.affection)}
          showMemory={Boolean(slots.memory)}
          showAccounts={Boolean(slots.accounts)}
          canGoToChat={bridgeReady && Boolean(activeRole)}
          saveState={saveState}
          onBack={onBackToList}
          onChangeTab={(tab) => { void onRequestTabChange(tab, () => { setTabSwitched(true); setActiveTab(tab); }); }}
          onGoToChat={onGoToChat}
          onReset={onResetRoleForm}
          onSave={onSaveRole}
        />
        {/* Enter-only: the outgoing tab leaves at once so switching never waits on an exit. */}
        <div key={tab} className={cx(tabSwitched && "motion-tab-enter")}>
          {content}
        </div>
      </div>
    </section>
  );
}
