import { matchesClientSchema, type ClientRole } from "../../../../client/src/api/responses.generated";

/** Legacy role mutations already use the common presenter; validate before storing their full result. */
export function readClientRole(value: unknown): ClientRole {
  if (!isRole(value)) throw new Error("角色响应缺少角色信息或格式无效");
  return value;
}
function isRole(value: unknown): value is ClientRole { return matchesClientSchema("ClientRole", value); }
