import type { ClientResponseMap } from "../../../../client/src/api/responses.generated";
import type { selectionFromRole } from "../../../../client/src/roles/useRoleModelSelection";
export { selectionFromRole } from "../../../../client/src/roles/useRoleModelSelection";
/** The safe model catalog owns the reasoning-level contract. */
export type ModelEffort = ClientResponseMap["roles.modelOptions"]["registrations"][number]["effort"];
/** Desktop menus present the shared selection without retaining a runtime snapshot. */
export type RoleModelSelection = ReturnType<typeof selectionFromRole>;
