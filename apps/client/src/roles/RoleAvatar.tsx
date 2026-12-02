import React from "react";
import type { ClientRole as RoleRecord } from "../api/responses.generated";
import { useRoleAssetUrl } from "./useRoleAssetUrl";
import { cx } from "@yinfengwindy/shiori-sdk";

const roleAvatarClass = "role-avatar grid h-8 w-8 place-items-center rounded-full border border-line-soft object-cover";

/**
 * A role's small round avatar for sidebar lists; falls back to its initial
 * when no avatar is set. Marked `data-vt-part="avatar"` so the chat list row
 * can morph it into the chat header on a role switch.
 */
export function RoleAvatar({ role }: { role: Pick<RoleRecord, "name" | "avatar_resource"> }) {
  const toFileUrl = useRoleAssetUrl();
  if (role.avatar_resource?.id) {
    return <img className={roleAvatarClass} src={toFileUrl(role.avatar_resource?.id)} alt={`${role.name} 的头像`} data-vt-part="avatar" />;
  }
  return (
    <span className={cx(roleAvatarClass, "bg-white/55 text-sm font-bold text-accent-text")} data-vt-part="avatar">
      {role.name.slice(0, 1).toUpperCase()}
    </span>
  );
}
