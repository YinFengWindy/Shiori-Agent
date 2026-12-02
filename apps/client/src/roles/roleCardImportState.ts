import type { RoleCardImportPreview } from "./types";
/** One prepared role-card preview and its visible lifetime. */
export type RoleCardImportState={status:"idle"|"previewing"|"ready";preview:RoleCardImportPreview|null;source:string};
/** Empty import state has no server-owned token. */
export const idleRoleCardImport:RoleCardImportState={status:"idle",preview:null,source:""};
