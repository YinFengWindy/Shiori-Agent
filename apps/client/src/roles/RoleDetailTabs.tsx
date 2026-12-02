import React from "react";
import { underlineTabClass } from "../shared/styles";

/** The role editor's available task sections. */
export type RoleDetailTabId = "profile" | "memory" | "affection" | "capabilities" | "accounts";

const tabs: Array<{ id: RoleDetailTabId; label: string }> = [
  { id: "profile", label: "资料" },
  { id: "memory", label: "记忆" },
  { id: "affection", label: "好感度" },
  { id: "capabilities", label: "能力" },
  { id: "accounts", label: "账号" },
];

/** Read-only tabs show no 重置 / 保存: nothing on them edits the role draft. */
export function roleDetailTabEditsDraft(tab: RoleDetailTabId) {
  return tab !== "memory" && tab !== "affection";
}

/** Renders the role-editor's task-focused navigation without adding another sidebar. */
export function RoleDetailTabs({
  activeTab,
  onChange,
  showAffection,
  showMemory = false,
  showAccounts = false,
}: {
  activeTab: RoleDetailTabId;
  onChange: (tab: RoleDetailTabId) => void;
  /** The affection plugin's tab. Hidden while that plugin contributes nothing. */
  showAffection: boolean;
  showMemory?: boolean;
  showAccounts?: boolean;
}) {
  const visible = tabs.filter((tab) => (tab.id !== "affection" || showAffection) && (tab.id !== "memory" || showMemory) && (tab.id !== "accounts" || showAccounts));
  return (
    <nav className="-mb-px flex min-w-0 items-center gap-6 overflow-x-auto" aria-label="角色详情分区">
      {visible.map((tab) => {
        const selected = activeTab === tab.id;
        return (
          <button
            className={underlineTabClass(selected)}
            key={tab.id}
            type="button"
            aria-current={selected ? "page" : undefined}
            onClick={() => onChange(tab.id)}
          >
            {tab.label}
          </button>
        );
      })}
    </nav>
  );
}
