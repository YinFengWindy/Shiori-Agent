import type { ClientRequest } from "../api/clientApi";
import { semanticListParams, type RoleSemanticQuery, type RoleSemanticFilters } from "./roleSemanticMemory";
/** Fixed host aliases bound to the actual authorization/connection/provider lifetime. */
export type MemoryReadContext = { request: ClientRequest; roleId: string; providerRevision: string; lifetime: number; refreshKey: number };
/** Every list/detail/document result belongs to one real provider activation. */
export function memoryReadKey(context: MemoryReadContext, ...parts: Array<string | number>) { return JSON.stringify([context.lifetime, context.roleId, context.providerRevision, context.refreshKey, ...parts]); }
function requireContext<T extends { role_id: string; provider_revision: string }>(context: MemoryReadContext, response: T) {
  if (response.role_id !== context.roleId || response.provider_revision !== context.providerRevision) throw new Error("记忆提供者或角色已改变");
  return response;
}
/** Only the active provider's declared document read is invoked. */
export async function readMemoryDocuments(context: MemoryReadContext) { return requireContext(context, await context.request("roles.memory.documents", { role_id: context.roleId, provider_revision: context.providerRevision })); }
/** Undeclared dimensions are omitted, including status before the provider declares it. */
export async function readSemanticBatch(context: MemoryReadContext, query: RoleSemanticQuery, page: number, filters: RoleSemanticFilters | null = null) {
  const allowed = { ...query, memory_type: filters?.memory_type?.includes(query.memory_type) ? query.memory_type : "", memory_domain: filters?.memory_domain?.includes(query.memory_domain) ? query.memory_domain : "", status: query.status && filters?.status?.includes(query.status) ? query.status : undefined };
  return requireContext(context, await context.request("roles.memory.semantic.list", { ...semanticListParams(context.roleId, allowed, page), provider_revision: context.providerRevision }));
}
/** A detail may disappear, but it must never return a different item. */
export async function readSemanticDetail(context: MemoryReadContext, itemId: string) {
  const response = requireContext(context, await context.request("roles.memory.semantic.detail", { role_id: context.roleId, provider_revision: context.providerRevision, item_id: itemId }));
  if (response.item && response.item.id !== itemId) throw new Error("记忆条目不匹配");
  return response;
}
