import React from "react";
import type { ReactNode } from "react";
import { cx, sidebarNavItemClass, type RoleRecord } from "@yinfengwindy/shiori-sdk";
import { formatChatListTime, previewFromRoleLastMessage, type RoleChatPreview } from "./roleChatPreview";
const roleCardClass = cx(sidebarNavItemClass, "grid min-h-[54px] grid-cols-[32px_minmax(0,1fr)] items-center gap-2.5 px-2 py-2 text-left text-[13px] leading-none text-ink-secondary disabled:cursor-default disabled:opacity-60");
/** Shared conversation rows used by both host layouts. */
export function RoleList({ roles, activeRoleId, activeRolePreview, unreadCounts, bridgeReady, now, onOpenRole, renderAvatar }: {
    roles: ReadonlyArray<Pick<RoleRecord, "id" | "name" | "last_message">>;
    activeRoleId: string;
    activeRolePreview?: RoleChatPreview | null;
    unreadCounts: Record<string, number>;
    bridgeReady: boolean;
    now: Date;
    onOpenRole: (id: string) => void;
    renderAvatar: (role: Pick<RoleRecord, "id" | "name" | "last_message">) => ReactNode;
}) {
    return <>{roles.map((role) => {
            const active = role.id === activeRoleId;
            const preview = active && activeRolePreview ? activeRolePreview : previewFromRoleLastMessage(role.last_message);
            const unread = unreadCounts[role.id] ?? 0;
            const time = preview ? formatChatListTime(preview.timestamp, now) : "";
            return (<button key={role.id} data-testid={`role-card-${role.id}`} data-chat-role-row={role.id} className={cx(roleCardClass, active && "active bg-white text-ink shadow-soft")} type="button" disabled={!bridgeReady} onClick={() => onOpenRole(role.id)}>
              {renderAvatar(role)}
              <span className="grid min-w-0 gap-1">
                <span className="flex min-w-0 items-baseline gap-2">
                  {/* The name hugs its text (the time is pushed right) so it morphs into the chat header at its own size. */}
                  <span className="role-name min-w-0 truncate font-semibold leading-tight" data-vt-part="name">{role.name}</span>
                  {time ? <span className="ml-auto flex-none text-caption leading-none tabular-nums text-ink-muted">{time}</span> : null}
                </span>
                {preview || unread ? (<span className="flex min-w-0 items-center gap-2">
                    <span className="role-preview min-w-0 flex-1 truncate text-caption leading-tight text-ink-muted" data-testid={`role-preview-${role.id}`}>
                      {preview?.text ?? ""}
                    </span>
                    {unread ? (<span className="grid h-[18px] min-w-[18px] flex-none place-items-center rounded-full bg-danger px-1 text-[11px] font-semibold leading-none tabular-nums text-white" aria-label={`${unread} 条未读主动消息`} data-testid={`role-unread-${role.id}`}>
                        {unread > 99 ? "99+" : unread}
                      </span>) : null}
                  </span>) : null}
              </span>
            </button>);
        })}</>;
}
