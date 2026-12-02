import type { ClientApplicationServices } from "../application/ClientApplication";
/** Remove a role from the sole cache only after its backend cleanup succeeds. */
export async function deleteClientRole(services: ClientApplicationServices, roleId: string) {
  const scope = services.sessions.getSnapshot().scope;
  const result = await services.request("roles.delete", { role_id: roleId });
  if (scope === services.sessions.getSnapshot().scope) services.sessions.removeRole(roleId);
  return result;
}
