function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Only the schema vocabulary emitted by the backend generator is supported. */
const schemaKeys = new Set(["$ref", "anyOf", "const", "enum", "type", "properties", "required", "additionalProperties", "items", "minimum", "maximum", "minLength", "maxLength", "pattern", "minItems", "maxItems", "title", "description", "default"]);

function json(value: unknown, depth: number): boolean {
  if (depth > 64) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(item => json(item, depth + 1));
  return isRecord(value) && Object.values(value).every(item => json(item, depth + 1));
}

function definition(name: string): unknown {
  return Object.entries(CLIENT_SCHEMA_DEFINITIONS).find(([key]) => key === name)?.[1];
}

function validate(schema: unknown, value: unknown, depth = 0): boolean {
  if (depth > 64 || !isRecord(schema) || Object.keys(schema).some(key => !schemaKeys.has(key))) return false;
  if (Object.keys(schema).every(key => key === "title" || key === "description" || key === "default")) return json(value, depth);
  if (typeof schema.$ref === "string") {
    if (!schema.$ref.startsWith("#/$defs/")) return false;
    return validate(definition(schema.$ref.slice(8)), value, depth + 1);
  }
  if (Array.isArray(schema.anyOf)) return schema.anyOf.some(item => validate(item, value, depth + 1));
  if ("const" in schema && value !== schema.const) return false;
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
  if (schema.type === "null") return value === null;
  if (schema.type === "string") return typeof value === "string"
    && (typeof schema.minLength !== "number" || [...value].length >= schema.minLength)
    && (typeof schema.maxLength !== "number" || [...value].length <= schema.maxLength)
    && (typeof schema.pattern !== "string" || new RegExp(schema.pattern, "u").test(value));
  if (schema.type === "boolean") return typeof value === "boolean";
  if (schema.type === "integer" || schema.type === "number") return typeof value === "number" && Number.isFinite(value)
    && (schema.type !== "integer" || Number.isSafeInteger(value))
    && (typeof schema.minimum !== "number" || value >= schema.minimum)
    && (typeof schema.maximum !== "number" || value <= schema.maximum);
  if (schema.type === "array") return Array.isArray(value)
    && (typeof schema.minItems !== "number" || value.length >= schema.minItems)
    && (typeof schema.maxItems !== "number" || value.length <= schema.maxItems)
    && value.every(item => validate(schema.items, item, depth + 1));
  if (schema.type !== "object" || !isRecord(value)) return false;
  const properties = isRecord(schema.properties) ? schema.properties : {};
  if (schema.required !== undefined && (!Array.isArray(schema.required)
    || schema.required.some(key => typeof key !== "string" || !Object.hasOwn(value, key)))) return false;
  return Object.entries(value).every(([key, item]) => {
    if (Object.hasOwn(properties, key)) return validate(properties[key], item, depth + 1);
    if (schema.additionalProperties === false) return false;
    if (schema.additionalProperties === true) return json(item, depth + 1);
    return validate(schema.additionalProperties, item, depth + 1);
  });
}

/** Match a generated model using the identical runtime on every host. */
export function matchesClientSchema(name: string, value: unknown): boolean {
  return validate(definition(name), value);
}
