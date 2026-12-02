import type React from "react";
import { useState } from "react";
import type { RoleFormState } from "../shared/types";

type MutableValue<T> = { current: T };

type UseRoleFormAdaptersArgs = {
  roleFormRef: MutableValue<RoleFormState>;
  setRoleForm: React.Dispatch<React.SetStateAction<RoleFormState>>;
};

/** Adapts role form state setters while keeping async consumers' latest-value refs synchronized. */
export function useRoleFormAdapters({
  roleFormRef,
  setRoleForm,
}: UseRoleFormAdaptersArgs) {
  const [editorLifetime, setEditorLifetime] = useState(0);
  function updateRoleForm(next: React.SetStateAction<RoleFormState>): void {
    const resolved = typeof next === "function" ? next(roleFormRef.current) : next;
    roleFormRef.current = resolved;
    setRoleForm(resolved);
  }

  /** Accepts a fresh persisted baseline or explicit reset, invalidating old confirmations. */
  function replaceRoleForm(next: RoleFormState): void {
    updateRoleForm(next);
    setEditorLifetime(value => value + 1);
  }

  return { updateRoleForm, replaceRoleForm, editorLifetime };
}
