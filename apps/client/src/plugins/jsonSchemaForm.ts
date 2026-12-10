import { isRecord } from "../shared/isRecord";

/** Presentation only: privacy classification belongs to the backend projection. */
export type PluginConfigField = {
  key: string; label: string; hint?: string; canReset: boolean;
  kind: "string" | "number" | "integer" | "boolean" | "enum" | "stringList" | "json";
  options?: string[]; unit?: string; min?: number; max?: number;
};

function effectiveSchema(schema: Record<string, unknown>): Record<string, unknown> {
  if (schema.type || schema.enum) return schema;
  const union = schema.anyOf ?? schema.oneOf;
  if (!Array.isArray(union)) return schema;
  const alternatives = union.filter(isRecord).filter(item => item.type !== "null");
  return alternatives.length === 1 ? { ...alternatives[0], ...schema } : schema;
}

/** Describe the safe projected schema without reconstructing hidden defaults or references. */
export function describePluginConfigFields(schema: Record<string, unknown>): PluginConfigField[] {
  const overridden = schema["x-shiori-overridden-fields"];
  return Object.entries(isRecord(schema.properties) ? schema.properties : {}).map(([key, raw]) => {
    const property = isRecord(raw) ? raw : {}, effective = effectiveSchema(property);
    const type = Array.isArray(effective.type) ? effective.type.find(item => item !== "null") : effective.type;
    const options = Array.isArray(effective.enum) && effective.enum.every(item => typeof item === "string") ? effective.enum : undefined;
    const items = isRecord(effective.items) ? effectiveSchema(effective.items) : {};
    const kind = options ? "enum" : type === "string" || type === "number" || type === "integer" || type === "boolean" ? type
      : type === "array" && items.type === "string" && !items.enum ? "stringList" : "json";
    return { key, kind, label: typeof property.title === "string" ? property.title : key,
      hint: typeof property.description === "string" ? property.description : undefined,
      canReset: Array.isArray(overridden) && overridden.includes(key), options, unit: typeof effective.unit === "string" ? effective.unit : undefined,
      min: typeof effective.minimum === "number" ? effective.minimum : typeof effective.exclusiveMinimum === "number" ? effective.exclusiveMinimum : undefined,
      max: typeof effective.maximum === "number" ? effective.maximum : typeof effective.exclusiveMaximum === "number" ? effective.exclusiveMaximum : undefined };
  });
}

/** Keep the original ordinary/advanced form grouping. */
export function partitionPluginConfigFields(fields: readonly PluginConfigField[]) {
  return { primary: fields.filter(field => field.kind !== "json"), advanced: fields.filter(field => field.kind === "json") };
}
