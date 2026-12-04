import React, { useState } from "react";
import { Ear, User } from "@phosphor-icons/react";
import { badgeClass, cx } from "@yinfengwindy/shiori-sdk";
import type { ClientPhoneMessage, ClientResource, ClientRole } from "../api/responses.generated";
import { compactIconButtonClass, compactTextButtonClass } from "../shared/styles";
import { RoleAvatar } from "../roles/RoleAvatar";

/** Descriptors keep original positions; quoted and own attachments never merge. */
function Media({ items, open }: { items: ClientResource[]; open: (item: ClientResource) => void }) {
  return <div className="flex flex-wrap gap-2">
    {items.map((item, index) => item.kind === "image" && item.availability === "available" && item.url ? (
      <button key={`${index}:${item.id}`} className={compactTextButtonClass} aria-label={`查看图片 ${item.name}`} onClick={() => open(item)}>
        <img src={item.url} alt={item.name} className="max-h-56 max-w-full rounded-md" />
      </button>
    ) : <span key={`${index}:${item.id}`} className="text-caption text-ink-muted">{item.name}{item.availability === "missing" ? "（文件不可用）" : ""}</span>)}
  </div>;
}

/** The existing left/right phone bubbles, identity badge, quote and listening mark. */
export function PhoneMessageRow({ row, role, open, onMember }: {
  row: ClientPhoneMessage;
  role: Pick<ClientRole, "name" | "avatar_resource"> | undefined;
  open: (item: ClientResource) => void;
  onMember?: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const right = row.sender === "role";
  const memberId = !right && !row.sender_is_user ? row.sender_id : null;
  const label = row.sender_name || row.sender_id;
  const collapsible = row.quote && (row.quote.content.length > 40 || row.quote.content.split("\n").length > 2);
  const avatar = row.sender_avatar_resource?.url
    ? <img src={row.sender_avatar_resource.url} alt="" className="h-8 w-8 rounded-full" /> : <User aria-hidden="true" />;
  return <li className={cx("flex min-w-0 items-start gap-2 px-3", right && "flex-row-reverse")} data-side={right ? "right" : "left"}>
    {right && role ? <RoleAvatar role={role} /> : memberId && onMember ? (
      <button className={compactIconButtonClass} aria-label={`${label || "成员"} 的档案`} onClick={() => onMember(memberId)}>{avatar}</button>
    ) : <span className="grid h-8 w-8 shrink-0 place-items-center text-ink-muted">{avatar}</span>}
    {/* Preserve the original phone bubble width, leaving space for the avatar. */}
    <div className={cx("grid min-w-0 max-w-[78%] gap-1", right ? "justify-items-end" : "justify-items-start")}>
      {!right || row.listened ? <span className="flex min-w-0 items-center gap-1 text-caption text-ink-muted">
        {row.listened ? <Ear role="img" aria-label="旁听" /> : null}
        {label ? <span className="truncate">{label}</span> : null}
        {row.sender_is_user ? <span className={badgeClass}>这是我</span> : null}
      </span> : null}
      {row.quote ? <blockquote className="m-0 grid gap-1 border-l border-line pl-3 text-caption text-ink-muted">
        <span>{row.quote.name || row.quote.sender_id}</span>
        <p className={cx("m-0 whitespace-pre-wrap", collapsible && !expanded && "line-clamp-2")}>{row.quote.content}</p>
        {collapsible ? <button className={compactTextButtonClass} onClick={() => setExpanded(!expanded)}>{expanded ? "收起" : "展开引用"}</button> : null}
        <Media items={row.quote.media_items} open={open} />
      </blockquote> : null}
      {row.content || row.mentions.length ? <p className={cx(
        "m-0 w-fit max-w-full whitespace-pre-wrap break-words rounded-md px-3 py-1.5 text-body-sm",
        row.listened ? "border border-dashed border-line bg-surface-soft text-ink-secondary"
          : right ? "bg-accent-soft text-ink shadow-soft" : "bg-surface text-ink shadow-soft",
      )}>
        {row.mentions.length ? <span className="text-accent-text">{row.mentions.map(mention => `@${mention.name || mention.id} `).join("")}</span> : null}
        {row.content}
      </p> : null}
      <Media items={row.media_items} open={open} />
    </div>
  </li>;
}
