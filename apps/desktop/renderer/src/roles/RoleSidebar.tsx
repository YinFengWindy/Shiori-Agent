import type {ClientRole as RoleRecord} from "../../../../client/src/api/responses.generated";
import {RoleList} from "../../../../client/src/roles/RoleList";
import React, { useEffect, useState } from "react";
import { Plus } from "@phosphor-icons/react";
import { emptyStateLines } from "../shared/mascot/mascotLines";
import { MascotEmptyState } from "../shared/mascot/MascotSpeech";
import { useMascotEnabled } from "../shared/mascot/useMascotEnabled";
import { SidebarResizeHandle } from "@yinfengwindy/shiori-sdk";
import {
  cx,
  pressableClass,
  secondarySidebarShellClass,
  PetalIcon,
} from "@yinfengwindy/shiori-sdk";
import { RoleAvatar } from "./RoleAvatar";
import { previewFromRoleLastMessage, type RoleChatPreview } from "./roleChatPreview";

type RoleSidebarProps = {
  roles: RoleRecord[];
  activeRoleId: string;
  unreadCounts: Record<string, number>;
  /** Live preview of the open conversation; overrides the active role's bridge preview. */
  activeRolePreview?: RoleChatPreview | null;
  bridgeReady: boolean;
  collapsed: boolean;
  animating: boolean;
  width: number;
  onOpenRole: (roleId: string) => void;
  onCreateRole: () => void;
  onBeginResize: (event: React.PointerEvent<HTMLDivElement>) => void;
};

/** The relative times in the list only change by the minute. */
const clockTickMs = 60_000;

const createRoleButtonClass = cx(
  pressableClass,
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-white/70 bg-gradient-accent px-3 text-body-sm text-ink shadow-soft hover:brightness-[1.03]",
);

/**
 * Friendly placeholder for a chat list with no roles yet, with the one
 * action that fixes it. With the 看板娘 on, 吟风 says it (her line is an
 * owner-approved exception to 「不写叙述文字」, #362 stage 10).
 */
function RoleSidebarEmptyState({ onCreateRole }: { onCreateRole: () => void }) {
  const createButton = (
    <button className={createRoleButtonClass} type="button" onClick={onCreateRole}>
      <Plus className="h-3.5 w-3.5" weight="bold" aria-hidden="true" />
      新建角色
    </button>
  );
  if (useMascotEnabled()) {
    return (
      <MascotEmptyState line={emptyStateLines.noRoles} layout="stack" className="px-1 pt-6" testId="role-list-empty">
        {createButton}
      </MascotEmptyState>
    );
  }
  return (
    <div className="grid justify-items-center gap-3 px-2 pt-10 text-center" data-testid="role-list-empty">
      <span className="grid h-11 w-11 place-items-center rounded-full bg-accent-softer text-accent">
        <PetalIcon className="h-5 w-5" />
      </span>
      <span className="text-body-sm text-ink-muted">还没有角色</span>
      {createButton}
    </div>
  );
}

/** Renders the conversation list sidebar and the sidebar resize handle. */
export function RoleSidebar({
  roles,
  activeRoleId,
  unreadCounts,
  activeRolePreview = null,
  bridgeReady,
  collapsed,
  animating,
  width,
  onOpenRole,
  onCreateRole,
  onBeginResize,
}: RoleSidebarProps) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), clockTickMs);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <aside
      className={cx("role-pane grid grid-rows-[minmax(0,1fr)] overflow-hidden", secondarySidebarShellClass({ animating, collapsed, inset: "list" }))}
      aria-hidden={collapsed}
      style={{ width }}
    >
      <div className="role-list scrollbar-stable grid min-h-0 content-start gap-1.5 overflow-x-hidden overflow-y-auto pr-0" data-testid="role-list">
        {roles.length ? <RoleList formatPreview={previewFromRoleLastMessage} roles={roles} activeRoleId={activeRoleId} activeRolePreview={activeRolePreview} unreadCounts={unreadCounts} bridgeReady={bridgeReady} now={now} onOpenRole={onOpenRole} renderAvatar={role=><RoleAvatar role={roles.find(item=>item.id===role.id)!}/>}/> : bridgeReady ? (
          <RoleSidebarEmptyState onCreateRole={onCreateRole} />
        ) : null}
      </div>
      <SidebarResizeHandle collapsed={collapsed} onBeginResize={onBeginResize} />
    </aside>
  );
}
