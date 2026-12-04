import type { ActiveClientEditor, ClientEditorIdentity, ClientEditorSource } from "../navigation/clientLeaveGuard";
import type { createRoleEditorStore } from "./roleEditorStore";
import type { createRoleCreationStore } from "./roleCreationStore";
import { selectRoleCreateState } from "./roleCreateSelectors";

/** Project the actual root role store, keeping its identity through saves and refreshes. */
export function createRoleEditorSource(owner: ReturnType<typeof createRoleEditorStore>): ClientEditorSource {
  let previous: ReturnType<typeof owner.getSnapshot> | undefined;
  let identity: ClientEditorIdentity | undefined;
  let snapshot: readonly ActiveClientEditor[] = [];
  return {
    subscribe: owner.subscribe,
    getSnapshot() {
      const state = owner.getSnapshot();
      if (previous === state) return snapshot;
      if (!identity || previous?.lifetime !== state.lifetime) identity = { key: `role:${state.roleId}:edit`, lifetime: state.lifetime };
      previous = state;
      snapshot = state.role ? [{ identity, label: state.role.name, dirty: owner.dirty(), pending: state.saving, unknown: false, discard: owner.reset }] : [];
      return snapshot;
    },
  };
}

/** Creation retains its real unknown/attachment-cleanup restrictions during navigation. */
export function createRoleCreationSource(owner: ReturnType<typeof createRoleCreationStore>): ClientEditorSource {
  let previous: ReturnType<typeof owner.getSnapshot> | undefined;
  let identity: ClientEditorIdentity | undefined;
  let snapshot: readonly ActiveClientEditor[] = [];
  let incarnation = 0;
  return {
    subscribe: owner.subscribe,
    getSnapshot() {
      const state = owner.getSnapshot();
      if (previous === state) return snapshot;
      if (!identity || previous?.targetId !== state.targetId) identity = { key: `role:${state.targetId}:create`, lifetime: ++incarnation };
      previous = state;
      snapshot = [{ identity, label: state.form.name || "新角色", dirty: state.status !== "created" && selectRoleCreateState(state.form, state.imported).formDirty, pending: state.creating || state.preparing, unknown: state.status === "unknown", discard: owner.discard }];
      return snapshot;
    },
  };
}
