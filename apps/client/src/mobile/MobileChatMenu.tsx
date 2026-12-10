import React from "react";
import { Brain, DeviceMobile, Images, ListChecks, MagnifyingGlass, Smiley, UserCircle } from "@phosphor-icons/react";
import { useClientOverlay } from "../navigation/ClientNavigation";
import type { MobileChatPage } from "../web/webHistory";
import { MobileRow, MobileSheet } from "./MobileUI";

/** The route-backed Sasuga sheet registers with the shared Back/leave owner. */
export function MobileChatMenu({ open, onClose, onTool, onDetails, onModels, imageCount }: {
  open: boolean;
  onClose(): void;
  onTool(page: MobileChatPage): void;
  onDetails(): void;
  onModels(): void;
  imageCount: number;
}) {
  useClientOverlay(open, { dismiss: onClose });
  return <MobileSheet open={open} onOpenChange={next => { if (!next) onClose(); }} title="聊天" className="mobile-chat-menu">
    <MobileRow label="角色详情" icon={<UserCircle />} onClick={onDetails} />
    <MobileRow label="模型与思考" icon={<Brain />} onClick={onModels} />
    <MobileRow label="搜索消息" icon={<MagnifyingGlass />} onClick={() => onTool("chat-search")} />
    <MobileRow label="聊天相册" icon={<Images />} value={`${imageCount} 张`} onClick={() => onTool("chat-gallery")} />
    <MobileRow label="当前状态" icon={<Smiley />} onClick={() => onTool("chat-status")} />
    <MobileRow label="后台任务" icon={<ListChecks />} onClick={() => onTool("chat-tasks")} />
    <MobileRow label="外部会话" icon={<DeviceMobile />} onClick={() => onTool("chat-phone")} />
  </MobileSheet>;
}
