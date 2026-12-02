import React from "react";
import type { ClientRole as RoleRecord } from "../api/responses.generated";
import type { ReactNode } from "react";
import { Brain, Chats } from "@phosphor-icons/react";
import {
  SettingsToggleCard,
  
  RoleCapabilityCard,
  roleToggleStatus,
} from "@yinfengwindy/shiori-sdk";
import type { RoleFormState } from "./types";
import { RoleEditorSection } from "./RoleEditorSection";

type RoleCapabilitiesPanelProps = {
  activeRole: RoleRecord | null;
  extensions?: ReactNode;
  bridgeReady: boolean;
  roleForm: RoleFormState;
  onUpdate: (next: React.SetStateAction<RoleFormState>) => void;
};

/** Groups runtime-facing role capabilities away from the core profile fields. */
export function RoleCapabilitiesPanel({ roleForm, onUpdate, extensions }: RoleCapabilitiesPanelProps) {

  return (
    <div className="grid gap-7 text-body text-ink">
      <RoleEditorSection title="运行能力">
        <div className="grid gap-4 sm:grid-cols-2">
          <RoleCapabilityCard
            icon={<Chats className="h-5 w-5" weight="duotone" />}
            title="自然聊天"
            status={roleToggleStatus(roleForm.naturalChatEnabled)}
            control={<SettingsToggleCard checked={roleForm.naturalChatEnabled} ariaLabel="自然聊天" onChange={(checked) => onUpdate((current) => ({ ...current, naturalChatEnabled: checked }))} />}
          />
          <RoleCapabilityCard
            icon={<Brain className="h-5 w-5" weight="duotone" />}
            title="NSFW 记忆"
            status={roleToggleStatus(roleForm.nsfwMemoryEnabled)}
            control={<SettingsToggleCard checked={roleForm.nsfwMemoryEnabled} ariaLabel="NSFW 记忆" onChange={(checked) => onUpdate((current) => ({ ...current, nsfwMemoryEnabled: checked }))} />}
          />
          {extensions}
        </div>
      </RoleEditorSection>
    </div>
  );
}
