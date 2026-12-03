import type { ClientResponseMap } from "../api/responses.generated";
import type { selectionFromRole } from "../roles/useRoleModelSelection";
export { selectionFromRole } from "../roles/useRoleModelSelection";
/** The safe model catalog owns the reasoning-level contract. */
export type ModelEffort = ClientResponseMap["roles.modelOptions"]["registrations"][number]["effort"];
/** Desktop menus present the shared selection without retaining a runtime snapshot. */
export type RoleModelSelection = ReturnType<typeof selectionFromRole>;
